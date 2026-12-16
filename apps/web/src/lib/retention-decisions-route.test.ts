import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { retentionOpportunities } from './retention-opportunities';
import { POST } from '../app/api/retention/decisions/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const account = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const accounts = [{ id: account, full_name: 'Synthetic account', account_type: 'personal' }];
const policies = [{ id: 'policy-1', client_id: account, line_of_business: 'Home', status: 'active',
  effective_date: '2026-01-01', expiration_date: '2026-12-31', renewal_date: null }];
const requests: URL[] = [];
let visible = true;
let stale = false;
function request(key?: string): NextRequest {
  const suggestion = retentionOpportunities(accounts, policies, new Date())[0].suggestions[0];
  return new NextRequest('http://localhost/api/retention/decisions', { method: 'POST',
    headers: { origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ account_id: account, suggestion_type: suggestion.type, evidence_key: key ?? suggestion.evidence_key,
      disposition: 'outside_coverage', notes: 'Confirmed', revision: 1 }) });
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-07-01T18:00:00Z'));
  requests.length = 0; visible = true; stale = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'assigned', 'policies.view': 'agency', 'policies.edit': 'assigned' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const data = url.pathname.endsWith('/clients') ? (visible ? accounts : [])
        : url.pathname.endsWith('/policies') ? policies
          : url.pathname.endsWith('/client_assets') ? [] : stale ? null : { id: 'decision', revision: 2 };
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
afterEach(() => vi.useRealTimers());

it('saves a current decision with assigned account scope and optimistic concurrency', async () => {
  expect((await POST(request())).status).toBe(200);
  expect(requests[0].searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(requests[0].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(requests[3].searchParams.get('revision')).toBe('eq.1');
});
it('rejects inaccessible accounts and stale evidence before writing', async () => {
  visible = false;
  expect((await POST(request())).status).toBe(404);
  expect(requests).toHaveLength(1);
  requests.length = 0; visible = true;
  expect((await POST(request('0'.repeat(64)))).status).toBe(409);
  expect(requests).toHaveLength(3);
});
it('reports concurrent decisions rather than overwriting them', async () => {
  stale = true;
  expect((await POST(request())).status).toBe(409);
});
