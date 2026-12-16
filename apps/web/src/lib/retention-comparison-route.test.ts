import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET } from '../app/api/retention/comparison/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const account = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
const policy = 'a6ed981f-0608-431d-8f47-135c696a0bd2';
const next = 'f51f09e2-65a1-4a14-8ec4-cde3d5bc137a';
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
let visible = true;
let linked = true;
beforeEach(() => {
  requests.length = 0; visible = true; linked = true;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'assigned', 'policies.view': 'agency' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const data = url.pathname.endsWith('/clients') ? (visible ? { id: account } : null)
        : url.pathname.endsWith('/policies') ? (url.searchParams.has('prior_policy_id') && !linked ? null : { id: policy, status: 'issued' })
          : [{ policy_id: policy, confirmation: { attested: true, confirmed_on: '2026-01-01', reference: 'Carrier',
            reviewed_details: { coverage_limits: 'Liability $100,000', deductibles: '$500', drivers: 'Private detail' } } },
          { policy_id: next, confirmation: { attested: false, reviewed_details: { coverage_limits: 'Unconfirmed' } } }];
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
const request = () => new NextRequest(`http://localhost/api/retention/comparison?account_id=${account}&policy_id=${policy}&next_policy_id=${next}`);
it('returns only confirmed comparable details after checking account and policy linkage', async () => {
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ current: { limits: 'Liability $100,000', deductibles: '$500',
    confirmed_on: '2026-01-01', reference: 'Carrier' }, next: null });
  expect(requests[0].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(requests[2].searchParams.get('prior_policy_id')).toBe(`eq.${policy}`);
});
it('does not load confirmation details for inaccessible or unrelated policies', async () => {
  visible = false;
  expect((await GET(request())).status).toBe(404);
  expect(requests).toHaveLength(1);
  visible = true; linked = false; requests.length = 0;
  expect((await GET(request())).status).toBe(409);
  expect(requests).toHaveLength(3);
});
