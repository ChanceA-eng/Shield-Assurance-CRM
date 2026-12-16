import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { POST } from '../app/api/retention/offers/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));

const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const account = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
const policy = 'a6ed981f-0608-431d-8f47-135c696a0bd2';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
let accountVisible = true;
let stale = false;
const body = { account_id: account, policy_id: policy, renewal_term: '2026-07-01',
  carrier: 'Carrier', premium: 1100, effective_date: '2026-07-01', expiration_date: '2027-07-01',
  source_reference: 'Written proposal', limits: '', deductibles: '', revision: 1 };

function request(payload: object = body): NextRequest {
  return new NextRequest('http://localhost/api/retention/offers', { method: 'POST',
    headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify(payload) });
}

beforeEach(() => {
  requests.length = 0; accountVisible = true; stale = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'assigned', 'policies.view': 'agency', 'policies.edit': 'assigned' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const data = url.pathname.endsWith('/clients') ? (accountVisible ? { id: account } : null)
        : url.pathname.endsWith('/policies') ? { id: policy, client_id: account, renewal_date: '2026-07-01', expiration_date: '2026-07-01' }
          : stale ? null : { id: 'offer', revision: 2 };
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});

it('checks producer or CSR assignment before editing the matching policy term', async () => {
  expect((await POST(request())).status).toBe(200);
  expect(requests[0].searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(requests[0].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(requests[1].searchParams.get('client_id')).toBe(`eq.${account}`);
  expect(requests[2].searchParams.get('revision')).toBe('eq.1');
});

it('does not access policies when the account is outside the assigned scope', async () => {
  accountVisible = false;
  expect((await POST(request())).status).toBe(404);
  expect(requests).toHaveLength(1);
});

it('rejects stale offer updates and invalid offer input', async () => {
  stale = true;
  expect((await POST(request())).status).toBe(409);
  requests.length = 0;
  expect((await POST(request({ ...body, premium: -1 }))).status).toBe(400);
  expect(requests).toHaveLength(0);
});

it('denies users without policy editing permission', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'assigned', 'policies.view': 'assigned' } } });
  expect((await POST(request())).status).toBe(403);
  expect(requests).toHaveLength(0);
});
