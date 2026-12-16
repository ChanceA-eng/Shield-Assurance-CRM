import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET } from '../app/api/retention/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
let fail = false;
let assignedOnly = false;
const clientRows = Array.from({ length: 501 }, (_, i) => ({ id: `account-${String(i).padStart(3, '0')}`, full_name: `Account ${i}` }));

beforeEach(() => {
  requests.length = 0; fail = false; assignedOnly = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: true } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      if (fail) return new Response(JSON.stringify({ code: 'XX000', message: 'database unavailable' }), { status: 500 });
      const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 500);
      let rows: object[] = [];
      if (url.pathname.endsWith('/clients')) rows = assignedOnly ? [clientRows[500]] : clientRows;
      if (url.pathname.endsWith('/policies') && url.searchParams.get('client_id')?.includes('account-500')) {
        rows = Array.from({ length: 501 }, (_, i) => ({ id: `policy-${i}`, client_id: 'account-500',
          line_of_business: i === 500 ? 'Home' : 'General liability', status: 'active',
          effective_date: '2020-01-01', expiration_date: '2099-01-01', renewal_date: null }));
      }
      return new Response(JSON.stringify(rows.slice(offset, offset + limit)), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});

it('pages through all accounts and policies before deriving recommendations', async () => {
  const response = await GET(new NextRequest('http://localhost/api/retention'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ total: 1, items: [{ account_id: 'account-500' }] });
  expect(requests.some((url) => url.pathname.endsWith('/clients') && url.searchParams.get('offset') === '500')).toBe(true);
  expect(requests.some((url) => url.pathname.endsWith('/policies') && url.searchParams.get('offset') === '500')).toBe(true);
});

it.each([
  { 'accounts.view': 'agency', 'policies.view': 'assigned' },
  { 'accounts.view': 'assigned', 'policies.view': 'agency' },
])('limits assigned users to producer or CSR accounts before loading policies: %s', async (grants) => {
  assignedOnly = true;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants } });
  const response = await GET(new NextRequest('http://localhost/api/retention'));
  expect(response.status).toBe(200);
  expect(requests[0].searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(requests[0].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(requests[1].searchParams.get('client_id')).toContain('account-500');
  expect(requests[1].searchParams.get('client_id')).not.toContain('account-000');
});

it('denies access without both account and policy permissions before reading data', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'accounts.view': 'agency' } } });
  expect((await GET(new NextRequest('http://localhost/api/retention'))).status).toBe(403);
  expect(requests).toHaveLength(0);
});

it('returns a failure rather than an empty success when a read fails', async () => {
  fail = true;
  expect((await GET(new NextRequest('http://localhost/api/retention'))).status).toBe(500);
});

it('filters derived opportunities and rejects invalid input', async () => {
  const response = await GET(new NextRequest('http://localhost/api/retention?type=bop_workers_comp'));
  expect(await response.json()).toMatchObject({ total: 1, items: [{ suggestions: [{ type: 'bop_workers_comp' }] }] });
  requests.length = 0;
  expect((await GET(new NextRequest('http://localhost/api/retention?page=-1'))).status).toBe(400);
  expect(requests).toHaveLength(0);
});
