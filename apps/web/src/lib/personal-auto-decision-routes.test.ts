import { beforeEach, expect, it, vi } from 'vitest';
import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET, POST } from '../app/api/personal-auto-readiness/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn(), apiActorName: () => 'Synthetic agent' }));
vi.mock('./automation-settings', () => ({ getAgencyTimeZone: vi.fn().mockResolvedValue('America/Phoenix') }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '039d0052-4587-4bb9-9f0b-d5b92407f58c';
const lead = '139d0052-4587-4bb9-9f0b-d5b92407f58c';
const account = '239d0052-4587-4bb9-9f0b-d5b92407f58c';
const user: User = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const url = `http://localhost/api/personal-auto-readiness?record_type=lead&record_id=${lead}`;
const request = (body?: Record<string, unknown>, origin = 'http://localhost') => new NextRequest(url, body ? {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
} : undefined);
let assets: Array<Record<string, unknown>>;
let jobs: Array<Record<string, unknown>>;
let scopeDenied: boolean;
let accountOwner: string;
let leadOwner: string;
let saves: Array<Record<string, unknown>>;

beforeEach(() => {
  vi.clearAllMocks();
  assets = [
    { id: 'car', title: 'Car', asset_type: 'vehicle', metadata: { details: { vin: 'EXAMPLE' } }, archived_at: null },
    { id: 'driver', title: 'Driver', asset_type: 'driver', metadata: { details: { dob: '1990-01-01', license_state: 'AZ' } }, archived_at: null },
  ];
  jobs = []; saves = []; scopeDenied = false; accountOwner = actor; leadOwner = actor;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'synthetic-key', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const path = new URL(String(input)).pathname.split('/').pop();
      if (path === 'personal_auto_decision_scope') return scopeDenied
        ? Response.json({ code: '42501', message: 'Not assigned.' }, { status: 403 }) : Response.json({ client_id: account });
      if (path === 'record_personal_auto_decision') { saves.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return Response.json({ id: 'saved' }); }
      if (path === 'leads') return Response.json({ id: lead, full_name: 'Applicant', email: 'person@example.invalid',
        phone: null, address: 'Example address', account_id: account, agent_user_id: leadOwner, csr_user_id: null });
      if (path === 'clients') return Response.json({ id: account, agent_user_id: accountOwner, csr_user_id: null });
      if (path === 'client_assets') return Response.json(assets);
      if (path === 'quote_intake_jobs') return Response.json(jobs);
      if (path === 'personal_auto_readiness_decisions') return Response.json([]);
      return Response.json({ code: 'P0002', message: 'Unexpected test query.' }, { status: 404 });
    } },
  }));
});

it('rejects stale and incomplete reviews while recording a reasoned exception', async () => {
  const review = await (await GET(request())).json() as { fingerprint: string; canMarkReady: boolean };
  expect(review.canMarkReady).toBe(true);
  assets.pop();
  expect((await POST(request({ decision: 'ready', fingerprint: review.fingerprint }))).status).toBe(409);
  const incomplete = await (await GET(request())).json() as { fingerprint: string; canMarkReady: boolean };
  expect(incomplete.canMarkReady).toBe(false);
  expect((await POST(request({ decision: 'ready', fingerprint: incomplete.fingerprint }))).status).toBe(409);
  expect((await POST(request({ decision: 'exception', fingerprint: incomplete.fingerprint, reason: ' ' }))).status).toBe(400);
  expect((await POST(request({ decision: 'exception', fingerprint: incomplete.fingerprint, reason: ' Approved after review ' }))).status).toBe(201);
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({ p_actor: actor, p_decision: 'exception', p_reason: 'Approved after review' });
});

it('rejects unresolved documents, unauthorized scope, and cross-origin decisions', async () => {
  jobs = [{ id: 'job', client_id: account, lead_id: lead, state: 'failed', file: { file_name: 'quote.pdf' } }];
  const review = await (await GET(request())).json() as { fingerprint: string; canMarkReady: boolean };
  expect(review.canMarkReady).toBe(false);
  expect((await POST(request({ decision: 'ready', fingerprint: review.fingerprint }))).status).toBe(409);
  expect((await POST(request({ decision: 'exception', fingerprint: review.fingerprint, reason: 'Review' }, 'https://other.invalid'))).status).toBe(403);
  scopeDenied = true;
  expect((await GET(request())).status).toBe(403);
  expect(saves).toHaveLength(0);
});

it('requires policy permission and respects assigned account scope', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
    'leads.view': 'assigned', 'accounts.view': 'assigned', 'documents.view': 'assigned', 'policies.view': 'assigned',
  } } });
  expect((await GET(request())).status).toBe(200);
  expect((await POST(request({ decision: 'exception', fingerprint: 'a'.repeat(64), reason: 'Review' }))).status).toBe(403);
  accountOwner = '339d0052-4587-4bb9-9f0b-d5b92407f58c';
  expect((await GET(request())).status).toBe(404);
  expect(saves).toHaveLength(0);
});

it('does not let assigned policy scope review an unassigned lead, even with agency lead access', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
    'leads.view': 'agency', 'accounts.view': 'agency', 'documents.view': 'agency', 'policies.view': 'assigned',
  } } });
  leadOwner = '339d0052-4587-4bb9-9f0b-d5b92407f58c';
  expect((await GET(request())).status).toBe(404);
});
