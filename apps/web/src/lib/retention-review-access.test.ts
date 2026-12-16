import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { POST, PATCH } from '../app/api/renewals/reviews/route';
import { GET as history } from '../app/api/retention/review-history/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const account = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
const policy = 'a6ed981f-0608-431d-8f47-135c696a0bd2';
const review = 'f51f09e2-65a1-4a14-8ec4-cde3d5bc137a';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
let visible = true;
let stale = false;
function post(payload: object, method = 'POST'): NextRequest {
  return new NextRequest('http://localhost/api/renewals/reviews', { method,
    headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify(payload) });
}
beforeEach(() => {
  requests.length = 0; visible = true; stale = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'assigned', 'policies.view': 'agency', 'policies.edit': 'assigned' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      let data: object | object[] | null = null;
      if (url.pathname.endsWith('/policies')) data = { id: policy, account_id: account, client_id: account,
        renewal_date: '2026-07-01', expiration_date: '2026-07-01', status: 'lapsed' };
      if (url.pathname.endsWith('/clients')) data = visible ? { id: account } : null;
      if (url.pathname.endsWith('/renewal_reviews')) {
        data = init?.method === 'POST' ? { id: review, version: 1 }
          : init?.method === 'PATCH' ? (stale ? null : { id: review, version: 2 })
            : { id: review, account_id: account, policy_id: policy, renewal_term: '2026-07-01',
              status: 'in_review', assigned_to: actor, next_policy_id: null, version: 1 };
      }
      if (url.pathname.endsWith('/renewal_review_events')) data = [{ id: 'event', to_status: 'in_review', snapshot: {}, created_at: '2026-07-01T00:00:00Z' }];
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
it('allows assigned staff to start an overdue investigation', async () => {
  const response = await POST(post({ policy_id: policy, renewal_term: '2026-07-01', notes: 'Investigate' }));
  expect(response.status).toBe(201);
  expect(requests[1].searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(requests[1].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
});
it('does not write or reveal history for an unassigned account', async () => {
  visible = false;
  expect((await POST(post({ policy_id: policy, renewal_term: '2026-07-01' }))).status).toBe(404);
  expect(requests.some((url) => url.pathname.endsWith('/renewal_reviews'))).toBe(false);
  requests.length = 0;
  expect((await history(new NextRequest(`http://localhost/api/retention/review-history?id=${review}`))).status).toBe(404);
  expect(requests.some((url) => url.pathname.endsWith('/renewal_review_events'))).toBe(false);
});
it('rejects concurrent edits and returns authorized review history', async () => {
  stale = true;
  expect((await PATCH(post({ id: review, version: 1, notes: 'Changed' }, 'PATCH'))).status).toBe(409);
  const response = await history(new NextRequest(`http://localhost/api/retention/review-history?id=${review}`));
  expect(await response.json()).toMatchObject({ events: [{ id: 'event' }] });
});
it('requires a documented reason for a non-renewal outcome', async () => {
  const response = await PATCH(post({ id: review, version: 1, status: 'non_renewed', notes: '' }, 'PATCH'));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ message: expect.stringContaining('reason') });
});
it('prevents assigning another owner without account assignment permission', async () => {
  const response = await PATCH(post({ id: review, version: 1, assigned_to: 'c854cbcc-f99a-4466-9a65-4b49326e3c30' }, 'PATCH'));
  expect(response.status).toBe(403);
  expect(requests.some((url) => url.pathname.endsWith('/agency_members'))).toBe(false);
});
