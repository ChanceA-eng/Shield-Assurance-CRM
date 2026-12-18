import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { GET, POST } from '../app/api/reports/agent-performance/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { getAgencyTimeZone } from './automation-settings';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./automation-settings', () => ({ getAgencyTimeZone: vi.fn() }));

const actor = '11111111-1111-4111-8111-111111111111';
const policy = '22222222-2222-4222-8222-222222222222';
const user = { id: actor, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01T00:00:00Z' };
let role: string;
let calls: URL[];
let conflict: boolean;
const req = (search = ''): NextRequest => new NextRequest(`http://localhost/api/reports/agent-performance${search}`);
const post = (body: object, origin = 'http://localhost'): NextRequest => new NextRequest('http://localhost/api/reports/agent-performance', {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.clearAllMocks(); role = 'owner'; calls = []; conflict = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'reports.view': 'agency', 'tasks.view': 'agency' } } });
  vi.mocked(getAgencyTimeZone).mockResolvedValue('America/Phoenix');
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      calls.push(url);
      if (url.pathname.endsWith('/agency_members') && url.searchParams.has('user_id')) return Response.json({ role, active: true });
      if (url.pathname.endsWith('/agency_members')) return Response.json([{ user_id: actor, team_name: '=Agent', email: 'agent@example.invalid', active: true }]);
      if (url.pathname.endsWith('/policy_sales_credits')) return Response.json([{
        policy_id: policy, seller_user_id: actor, bound_on: '2026-12-01', written_premium: '125.25', revision: 1,
        policies: { id: policy, client_id: null, insured_name: '+Example', carrier: 'Carrier', status: 'issued' },
      }]);
      if (url.pathname.endsWith('/active_workspace_tasks')) return Response.json([{ assignee: 'agent@example.invalid', due_date: '2026-12-02T18:00:00Z', completed_at: '2026-12-02T17:00:00Z' }]);
      if (url.pathname.endsWith('/save_policy_sales_credit')) return conflict
        ? Response.json({ code: '40001', message: 'Sales credit changed. Reload and try again.' }, { status: 409 })
        : Response.json({ policy_id: policy, revision: 1 });
      throw new Error(`Unexpected request: ${url.pathname}`);
    } },
  }));
});

describe('agent performance report API', () => {
  it('requires an authenticated owner or admin with agency report access', async () => {
    vi.mocked(getApiSession).mockResolvedValueOnce({ user: null, error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) });
    expect((await GET(req())).status).toBe(401);
    role = 'agent';
    expect((await GET(req())).status).toBe(403);
    expect(calls.every((url) => url.pathname.endsWith('/agency_members'))).toBe(true);
  });

  it('filters sales by carrier and period while task rates remain across carriers', async () => {
    const response = await GET(req('?range=mtd&carrier=Carrier'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ rows: [{ id: actor, premium: 125.25, onTime: 1, timed: 1 }] });
    expect(calls.find((url) => url.pathname.endsWith('/policy_sales_credits'))?.searchParams.get('policies.carrier')).toBe('eq.Carrier');
    expect(calls.find((url) => url.pathname.endsWith('/active_workspace_tasks'))?.searchParams.has('policies.carrier')).toBe(false);
  });

  it('omits task metrics without agency task access and protects CSV from formulas', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'reports.view': 'agency' } } });
    const response = await GET(req('?format=policies-csv'));
    const csv = await response.text();
    expect(csv).toContain('"\'=Agent"');
    expect(csv).toContain('"\'+Example"');
    expect(calls.some((url) => url.pathname.endsWith('/active_workspace_tasks'))).toBe(false);
  });

  it('filters unassigned sales without crediting them to an agent', async () => {
    const response = await GET(req('?agent=unassigned'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ rows: [] });
  });

  it('rejects cross-origin and invalid writes, and reports concurrent corrections', async () => {
    const body = { policyId: policy, sellerId: actor, boundOn: '2026-01-02', premium: 125.25, revision: 0 };
    expect((await POST(post(body, 'https://other.invalid'))).status).toBe(403);
    expect((await POST(post({ ...body, premium: 1.234 }))).status).toBe(400);
    conflict = true;
    expect((await POST(post(body))).status).toBe(409);
  });
});
