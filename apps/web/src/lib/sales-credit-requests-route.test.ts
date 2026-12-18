import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { GET, PATCH, POST } from '../app/api/sales-credit-requests/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { getAgencyTimeZone } from './automation-settings';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./automation-settings', () => ({ getAgencyTimeZone: vi.fn() }));

const actor = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const policy = '33333333-3333-4333-8333-333333333333';
const user = { id: actor, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01T00:00:00Z' };
const input = { id, insured: 'Insured', number: 'ABC', carrier: 'Carrier', boundOn: '2026-01-01', premium: 125 };
let role: string;
let calls: Array<{ url: URL; body: string }>;
let conflict: boolean;
const read = (query = ''): NextRequest => new NextRequest(`http://localhost/api/sales-credit-requests${query}`);
const write = (method: 'POST' | 'PATCH', body: object, origin = 'http://localhost'): NextRequest =>
  new NextRequest('http://localhost/api/sales-credit-requests', {
    method, headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks(); role = 'agent'; calls = []; conflict = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {} } });
  vi.mocked(getAgencyTimeZone).mockResolvedValue('America/Phoenix');
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false },
    global: { fetch: async (request, init) => {
      const url = new URL(typeof request === 'string' ? request : request instanceof URL ? request.href : request.url);
      calls.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
      if (url.pathname.endsWith('/agency_members') && url.searchParams.has('user_id')) return Response.json({ role, active: true });
      if (url.pathname.endsWith('/agency_members')) return Response.json([{ user_id: actor, team_name: 'Agent', email: null, active: true }]);
      if (url.pathname.endsWith('/sales_credit_requests')) return Response.json([]);
      if (url.pathname.endsWith('/policies')) return Response.json([]);
      if (url.pathname.endsWith('/submit_sales_credit_request')) return Response.json(id);
      if (url.pathname.endsWith('/review_sales_credit_request')) return conflict
        ? Response.json({ code: '40001', message: 'Sales credit changed. Reload and try again.' }, { status: 409 })
        : Response.json(null);
      throw new Error(`Unexpected request: ${url.pathname}`);
    } },
  }));
});

describe('sales credit requests API', () => {
  it('lets agents submit their own sale but restricts their inbox and policy search', async () => {
    expect((await POST(write('POST', input))).status).toBe(201);
    expect(JSON.parse(calls.find((call) => call.url.pathname.endsWith('/submit_sales_credit_request'))!.body))
      .toMatchObject({ p_actor: actor, p_id: id, p_number: 'ABC', p_premium: 125 });
    expect((await GET(read())).status).toBe(200);
    expect(calls.find((call) => call.url.pathname.endsWith('/sales_credit_requests'))?.url.searchParams.get('submitted_by')).toBe(`eq.${actor}`);
    expect((await GET(read('?section=policies&search=ABC'))).status).toBe(403);
    expect((await PATCH(write('PATCH', { id, outcome: 'approved', policy, seller: actor, revision: 0 }))).status).toBe(403);
  });

  it('requires an active admin with agency report access to review', async () => {
    role = 'admin';
    expect((await GET(read('?section=policies&search=ABC'))).status).toBe(403);
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'reports.view': 'agency' } } });
    expect((await GET(read('?section=policies&search=ABC'))).status).toBe(200);
    conflict = true;
    expect((await PATCH(write('PATCH', { id, outcome: 'approved', policy, seller: actor, revision: 0 }))).status).toBe(409);
  });

  it('rejects invalid submissions, cross-origin writes, and a decline without a reason', async () => {
    expect((await POST(write('POST', input, 'https://other.invalid'))).status).toBe(403);
    expect((await POST(write('POST', { ...input, premium: 1.234 }))).status).toBe(400);
    role = 'owner';
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
    expect((await PATCH(write('PATCH', { id, outcome: 'declined', reason: '' }))).status).toBe(400);
  });
});
