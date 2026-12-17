import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET } from '../app/api/retention/route';
import { retentionOpportunities } from './retention-opportunities';
import { retentionBook } from './retention-book';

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

it('reads property details from asset metadata for shared reviews', async () => {
  const db = createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const rows = url.pathname.endsWith('/clients') ? [{ id: 'a', full_name: 'Example' }]
        : url.pathname.endsWith('/client_assets') ? [{ id: 'h', client_id: 'a', asset_type: 'property',
          metadata: { details: { use: 'Primary home' } } }] : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  });
  const book = await retentionBook(db, 'agency', actor);
  expect(book.assets[0]).toMatchObject({ details: { use: 'Primary home' } });
  const select = requests.find((url) => url.pathname.endsWith('/client_assets'))?.searchParams.get('select');
  expect(select).toContain('metadata');
  expect(select).not.toContain('details');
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

it('ranks the remaining open recommendations rather than closed evidence', async () => {
  const accounts = [{ id: 'a', full_name: 'Alpha', account_type: 'personal' }, { id: 'b', full_name: 'Beta', account_type: 'personal' }];
  const policies = accounts.map((account) => ({ id: `p-${account.id}`, client_id: account.id,
    line_of_business: account.id === 'a' ? 'Home' : 'Auto', status: 'active', effective_date: '2020-01-01',
    expiration_date: '2099-01-01', renewal_date: null }));
  const assets = [{ id: 'v', client_id: 'a', asset_type: 'vehicle' }, { id: 'h', client_id: 'b', asset_type: 'property' }];
  const home = retentionOpportunities(accounts, policies, new Date(), assets).find((item) => item.account_id === 'a')
    ?.suggestions.find((item) => item.type === 'home_auto');
  if (!home) throw new Error('Expected home opportunity');
  const decisions = [{ account_id: 'a', suggestion_type: 'home_auto', evidence_key: home.evidence_key,
    disposition: 'outside_coverage', notes: '', assigned_to: actor, revision: 1 }];
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const rows = url.pathname.endsWith('/clients') ? accounts : url.pathname.endsWith('/policies') ? policies
        : url.pathname.endsWith('/client_assets') ? assets : url.pathname.endsWith('/retention_opportunity_decisions') ? decisions : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const response = await GET(new NextRequest('http://localhost/api/retention'));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.items.map((item: { account_id: string }) => item.account_id)).toEqual(['b', 'a']);
  expect(body.items[1].priority.reason).toBe('Coverage review');
});

it('surfaces single-policy discovery when specific reviews are closed and respects its own decision', async () => {
  const accounts = [{ id: 'a', full_name: 'Alpha', account_type: 'personal' }];
  const policies = [{ id: 'p', client_id: 'a', line_of_business: 'Home', status: 'active',
    effective_date: '2020-01-01', expiration_date: '2099-01-01', renewal_date: null }];
  const [opportunity] = retentionOpportunities(accounts, policies, new Date());
  const decisions = opportunity.suggestions.filter((item) => item.type !== 'single_policy_review')
    .map((item) => ({ account_id: 'a', suggestion_type: item.type, evidence_key: item.evidence_key,
      disposition: 'reviewed', notes: '', assigned_to: actor, revision: 1 }));
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const rows = url.pathname.endsWith('/clients') ? accounts : url.pathname.endsWith('/policies') ? policies
        : url.pathname.endsWith('/retention_opportunity_decisions') ? decisions : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  expect(await (await GET(new NextRequest('http://localhost/api/retention'))).json())
    .toMatchObject({ total: 1, items: [{ suggestions: [{ type: 'single_policy_review' }] }] });
  const fallback = opportunity.suggestions.find((item) => item.type === 'single_policy_review');
  if (!fallback) throw new Error('Expected single-policy discovery');
  decisions.push({ account_id: 'a', suggestion_type: fallback.type, evidence_key: fallback.evidence_key,
    disposition: 'reviewed', notes: '', assigned_to: actor, revision: 1 });
  expect(await (await GET(new NextRequest('http://localhost/api/retention'))).json()).toMatchObject({ total: 0 });
});
