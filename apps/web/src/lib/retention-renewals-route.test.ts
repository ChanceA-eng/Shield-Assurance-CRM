import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET } from '../app/api/retention/renewals/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./automation-settings', () => ({ getAgencyTimeZone: vi.fn().mockResolvedValue('America/Phoenix') }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
const accounts = Array.from({ length: 501 }, (_, i) => ({ id: `account-${String(i).padStart(3, '0')}`, full_name: `Account ${i}` }));
let assignedOnly = false;
let hasRenewal = true;
let missingReviews = false;
let missingSettings = false;
let failure = false;
let manyRenewals = false;
let manyClients = false;

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-07-01T18:00:00Z'));
  requests.length = 0; assignedOnly = false; hasRenewal = true; missingReviews = false; missingSettings = false; failure = false; manyRenewals = false; manyClients = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: true } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      if (failure && url.pathname.endsWith('/clients')) return new Response(JSON.stringify({ code: 'XX000', message: 'database unavailable' }), { status: 500 });
      if ((missingReviews && url.pathname.endsWith('/renewal_reviews')) || (missingSettings && url.pathname.endsWith('/retention_center_settings'))) {
        return new Response(JSON.stringify({ code: 'PGRST205', message: 'relation unavailable' }), { status: 404 });
      }
      if (url.pathname.endsWith('/retention_center_settings')) return new Response(JSON.stringify({ premium_percent: 10, premium_dollars: null, revision: 1 }), { headers: { 'Content-Type': 'application/json' } });
      const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 500);
      let rows: object[] = [];
      if (url.pathname.endsWith('/clients')) rows = assignedOnly ? [accounts[500]] : accounts;
      if (hasRenewal && url.pathname.endsWith('/policies') && url.searchParams.get('client_id')?.includes('account-500')) {
        rows = Array.from({ length: 501 }, (_, i) => ({ id: `policy-${i}`, client_id: 'account-500',
          insured_name: 'Synthetic account', policy_number: null, carrier: 'Carrier', line_of_business: 'Home', premium: 1000,
          status: 'active', effective_date: '2025-07-01', expiration_date: manyRenewals || i === 500 ? '2026-07-01' : '2027-07-01',
          renewal_date: manyRenewals || i === 500 ? '2026-07-01' : '2027-07-01', prior_policy_id: null }));
      }
      if (manyClients && url.pathname.endsWith('/policies')) {
        rows = accounts.slice(0, 31).filter((account) => url.searchParams.get('client_id')?.includes(account.id)).map((account) => ({
          id: `policy-${account.id}`, client_id: account.id, insured_name: account.full_name, policy_number: null,
          carrier: 'Carrier', line_of_business: 'Home', premium: 1000, status: 'active', effective_date: '2025-07-01',
          expiration_date: '2026-07-01', renewal_date: '2026-07-01', prior_policy_id: null,
        }));
      }
      return new Response(JSON.stringify(rows.slice(offset, offset + limit)), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
afterEach(() => vi.useRealTimers());

it('pages through accounts and policies before grouping renewals', async () => {
  const response = await GET(new NextRequest('http://localhost/api/retention/renewals'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ total: 1, items: [{ account_id: 'account-500', renewals: [{ policy: { id: 'policy-500' } }] }] });
  expect(requests.some((url) => url.pathname.endsWith('/clients') && url.searchParams.get('offset') === '500')).toBe(true);
  expect(requests.some((url) => url.pathname.endsWith('/policies') && url.searchParams.get('offset') === '500')).toBe(true);
});

it('summarizes all policies beyond pagination and keeps unavailable reviews explicit', async () => {
  manyRenewals = true; missingReviews = true;
  const response = await GET(new NextRequest('http://localhost/api/retention/renewals?summary=true'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ summary: { renewing_policies: 501, renewing_clients: 1,
    overdue_policies: null, sales_clients_without_renewal: 0 }, review_warning: expect.stringContaining('20261105260000') });
});

it('counts clients beyond the first renewal page', async () => {
  manyClients = true;
  const response = await GET(new NextRequest('http://localhost/api/retention/renewals?summary=true'));
  expect((await response.json()).summary).toMatchObject({ renewing_policies: 31, renewing_clients: 31 });
  const page = await GET(new NextRequest('http://localhost/api/retention/renewals'));
  expect(await page.json()).toMatchObject({ total: 31, items: expect.arrayContaining([expect.objectContaining({ account_id: 'account-000' })]) });
});

it('scopes summaries to assigned clients and rejects filtered summaries', async () => {
  assignedOnly = true;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'assigned', 'policies.view': 'agency' } } });
  const response = await GET(new NextRequest('http://localhost/api/retention/renewals?summary=true'));
  expect((await response.json()).summary.renewing_clients).toBe(1);
  expect(requests.find((url) => url.pathname.endsWith('/clients'))?.searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect((await GET(new NextRequest('http://localhost/api/retention/renewals?summary=true&q=test'))).status).toBe(400);
});

it('limits assigned users before querying policies', async () => {
  assignedOnly = true;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'assigned', 'policies.view': 'agency' } } });
  expect((await GET(new NextRequest('http://localhost/api/retention/renewals'))).status).toBe(200);
  const clientRequest = requests.find((url) => url.pathname.endsWith('/clients'));
  expect(clientRequest?.searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(clientRequest?.searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(requests.find((url) => url.pathname.endsWith('/policies'))?.searchParams.get('client_id')).not.toContain('account-000');
});

it('denies access without both account and policy permissions', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'agency' } } });
  expect((await GET(new NextRequest('http://localhost/api/retention/renewals'))).status).toBe(403);
  expect(requests).toHaveLength(0);
});

it('exposes premium-risk controls only to administrators', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'agency', 'policies.view': 'agency', 'policies.edit': 'agency' } } });
  expect(await (await GET(new NextRequest('http://localhost/api/retention/renewals'))).json())
    .toMatchObject({ can_edit_settings: false });
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'accounts.view': 'agency', 'policies.view': 'agency', 'agency.manage': 'agency' } } });
  expect(await (await GET(new NextRequest('http://localhost/api/retention/renewals'))).json())
    .toMatchObject({ can_edit_settings: true });
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: false } });
  expect(await (await GET(new NextRequest('http://localhost/api/retention/renewals'))).json())
    .toMatchObject({ can_edit_settings: false });
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: true } });
  expect(await (await GET(new NextRequest('http://localhost/api/retention/renewals'))).json())
    .toMatchObject({ can_edit_settings: true });
});

it('shows renewals while explicitly reporting missing review data', async () => {
  missingReviews = true;
  const response = await GET(new NextRequest('http://localhost/api/retention/renewals'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ total: 1, review_warning: expect.stringContaining('20261105260000') });
});

it('does not require the review table for an empty renewal list', async () => {
  hasRenewal = false; missingReviews = true;
  const response = await GET(new NextRequest('http://localhost/api/retention/renewals'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ total: 0 });
  expect(requests.some((url) => url.pathname.endsWith('/renewal_reviews'))).toBe(false);
});

it('discloses missing settings schema and uses the documented default', async () => {
  missingSettings = true; hasRenewal = false;
  const response = await GET(new NextRequest('http://localhost/api/retention/renewals'));
  expect(await response.json()).toMatchObject({ settings: { premium_percent: 10 }, setup_warning: expect.stringContaining('20261211140000') });
});

it('does not turn a database failure into an empty success', async () => {
  failure = true;
  expect((await GET(new NextRequest('http://localhost/api/retention/renewals'))).status).toBe(500);
});

it('filters the full result by actual premium risk rather than treating unknown as low risk', async () => {
  const unknown = await GET(new NextRequest('http://localhost/api/retention/renewals?risk=unknown'));
  expect(await unknown.json()).toMatchObject({ total: 1 });
  const high = await GET(new NextRequest('http://localhost/api/retention/renewals?risk=high'));
  expect(await high.json()).toMatchObject({ total: 0 });
});
