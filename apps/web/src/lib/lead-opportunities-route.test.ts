import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/leads/opportunities/route';
import { getApiSession } from './api-auth';
import { leadOpportunities } from './lead-opportunities';
import { getSupabaseServerClient } from './supabase-server';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
let fail = false;
let assignedOnly = false;
const leads = Array.from({ length: 501 }, (_, index) => ({
  id: `lead-${index}`, full_name: `Lead ${index}`, account_id: null, primary_coverage: index === 500 ? 'Home' : null,
  line_of_business: 'personal', form_payload: null,
}));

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
      const rows = url.pathname.endsWith('/leads') ? assignedOnly ? [leads[500]] : leads : [];
      return new Response(JSON.stringify(rows.slice(offset, offset + limit)), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});

it('evaluates the complete active lead population before paging', async () => {
  const response = await GET(new NextRequest('http://localhost/api/leads/opportunities'));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.total).toBe(501);
  expect(body.items[0].lead_id).toBe('lead-500');
  expect(body.items[1].suggestions[0].title).toBe('Complete coverage details');
  expect(requests.some((url) => url.pathname.endsWith('/leads') && url.searchParams.get('offset') === '500')).toBe(true);
});
it('applies assigned access before loading lead assets', async () => {
  assignedOnly = true;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null,
    teamAccess: { mode: 'restricted', grants: { 'leads.view': 'assigned' } } });
  expect((await GET(new NextRequest('http://localhost/api/leads/opportunities'))).status).toBe(200);
  expect(requests[0].searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(requests[0].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(requests[1].searchParams.get('lead_id')).toContain('lead-500');
  expect(requests[1].searchParams.get('lead_id')).not.toContain('lead-0');
});
it('denies access and reports database errors instead of returning an empty queue', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {} } });
  expect((await GET(new NextRequest('http://localhost/api/leads/opportunities'))).status).toBe(403);
  expect(requests).toHaveLength(0);
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: true } });
  fail = true;
  expect((await GET(new NextRequest('http://localhost/api/leads/opportunities'))).status).toBe(500);
});
it('does not expose linked-account assets without access to the account', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null,
    teamAccess: { mode: 'restricted', grants: { 'leads.view': 'agency' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const rows = url.pathname.endsWith('/leads') ? [{ id: 'lead', full_name: 'Lead', account_id: 'private-account',
        primary_coverage: 'Home', line_of_business: 'personal', form_payload: { agent_intake: { kind: 'personal',
          captured_at: '2026-06-30', answers: { coverages: ['home'] } } } }]
        : url.pathname.endsWith('/client_assets') ? [{ lead_id: 'lead', client_id: 'private-account', asset_type: 'vehicle' }] : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const response = await GET(new NextRequest('http://localhost/api/leads/opportunities'));
  const body = await response.json();
  expect(body.items[0].suggestions.map((item: { title: string }) => item.title)).toEqual(['Review requested coverage']);
  expect(requests.some((url) => url.pathname.endsWith('/clients'))).toBe(false);
  expect(body.linked_account_assets_limited).toBe(true);
});
it('does not group leads by an inaccessible account or reveal its identity', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null,
    teamAccess: { mode: 'restricted', grants: { 'leads.view': 'agency' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const rows = url.pathname.endsWith('/leads') ? [
        { ...leads[0], id: 'one', full_name: 'One', account_id: 'private-account' },
        { ...leads[0], id: 'two', full_name: 'Two', account_id: 'private-account' },
      ] : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const body = await (await GET(new NextRequest('http://localhost/api/leads/opportunities'))).json();
  expect(body.total_groups).toBe(2);
  expect(body.items.every((item: { accessible_account: unknown }) => item.accessible_account === null)).toBe(true);
  expect(JSON.stringify(body)).not.toContain('private-account');
});
it('uses accessible linked-account assets once per lead without double-counting shared records', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null,
    teamAccess: { mode: 'restricted', grants: { 'leads.view': 'agency', 'accounts.view': 'assigned' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const makeLead = (id: string) => ({ id, full_name: id, account_id: 'account', primary_coverage: 'Home',
        line_of_business: 'personal', form_payload: { agent_intake: { kind: 'personal', captured_at: '2026-06-30',
          answers: { coverages: ['home'] } } } });
      const firstAsset = { id: 'one', lead_id: 'lead-1', client_id: 'account', asset_type: 'vehicle',
        metadata: { details: { year: '2021', make: 'Toyota', model: 'Camry', vin: 'private' } } };
      const rows = url.pathname.endsWith('/leads') ? [makeLead('lead-1'), makeLead('lead-2')]
        : url.pathname.endsWith('/clients') ? [{ id: 'account' }]
          : url.pathname.endsWith('/client_assets') ? url.searchParams.has('client_id')
            ? [firstAsset, { id: 'two', lead_id: null, client_id: 'account', asset_type: 'vehicle' }] : [firstAsset]
            : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const body = await (await GET(new NextRequest('http://localhost/api/leads/opportunities'))).json();
  expect(body.items).toHaveLength(2);
  expect(body.total_groups).toBe(1);
  for (const item of body.items) {
    expect(item.suggestions.find((entry: { type: string }) => entry.type === 'personal_auto'))
      .toMatchObject({ evidence: '2 vehicles are recorded on the lead or linked account. Recorded: 2021 Toyota Camry.' });
  }
  const accountQuery = requests.find((url) => url.pathname.endsWith('/clients'));
  expect(accountQuery?.searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(accountQuery?.searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(body.linked_account_assets_limited).toBe(false);
});
it('keeps visible linked leads together across pages without losing individual opportunities', async () => {
  const groupedLeads = [
    { ...leads[0], id: 'linked-first', full_name: 'A', account_id: 'account' },
    ...Array.from({ length: 26 }, (_, index) => ({ ...leads[0], id: `other-${index}`,
      full_name: `B${String(index).padStart(2, '0')}` })),
    { ...leads[0], id: 'linked-last', full_name: 'Z', account_id: 'account' },
  ];
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const rows = url.pathname.endsWith('/leads') ? groupedLeads
        : url.pathname.endsWith('/clients') ? [{ id: 'account', full_name: 'Accessible account' }] : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const first = await (await GET(new NextRequest('http://localhost/api/leads/opportunities?page=0'))).json();
  const second = await (await GET(new NextRequest('http://localhost/api/leads/opportunities?page=1'))).json();
  expect(first).toMatchObject({ total: 28, total_groups: 27 });
  expect(first.items.filter((item: { accessible_account: { id: string } | null }) => item.accessible_account?.id === 'account'))
    .toMatchObject([{ lead_id: 'linked-first', accessible_account: { name: 'Accessible account' } },
      { lead_id: 'linked-last', accessible_account: { name: 'Accessible account' } }]);
  expect(new Set([...first.items, ...second.items].map((item: { lead_id: string }) => item.lead_id)).size).toBe(28);
});
it('does not load account evidence when an assigned-scope account is not visible', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null,
    teamAccess: { mode: 'restricted', grants: { 'leads.view': 'agency', 'accounts.view': 'assigned' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const rows = url.pathname.endsWith('/leads') ? [{ ...leads[500], id: 'lead', account_id: 'private-account',
        form_payload: { agent_intake: { kind: 'personal', answers: { coverages: ['home'] } } } }]
        : url.pathname.endsWith('/client_assets') ? [{ id: 'vehicle', lead_id: 'lead', client_id: 'private-account', asset_type: 'vehicle' }]
          : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const body = await (await GET(new NextRequest('http://localhost/api/leads/opportunities'))).json();
  expect(body.items[0].suggestions.map((item: { type: string }) => item.type)).toEqual(['requested_coverage']);
  expect(body.items[0].accessible_account).toBeNull();
  expect(body.linked_account_assets_limited).toBe(true);
  expect(requests.some((url) => url.pathname.endsWith('/client_assets') && url.searchParams.has('client_id'))).toBe(false);
});
it('evaluates all accessible linked-account assets beyond the first database page', async () => {
  const assets = Array.from({ length: 501 }, (_, index) => ({
    id: `vehicle-${index}`, lead_id: null, client_id: 'account', asset_type: 'vehicle',
  }));
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const rows = url.pathname.endsWith('/leads') ? [{ ...leads[500], id: 'lead', account_id: 'account',
        form_payload: { agent_intake: { kind: 'personal', answers: { coverages: ['home'] } } } }]
        : url.pathname.endsWith('/clients') ? [{ id: 'account' }]
          : url.pathname.endsWith('/client_assets') && url.searchParams.has('client_id') ? assets.slice(offset, offset + 500) : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const body = await (await GET(new NextRequest('http://localhost/api/leads/opportunities'))).json();
  expect(body.items[0].suggestions.find((item: { type: string }) => item.type === 'personal_auto').evidence)
    .toContain('501 vehicles');
  expect(requests.some((url) => url.pathname.endsWith('/client_assets')
    && url.searchParams.has('client_id') && url.searchParams.get('offset') === '500')).toBe(true);
});
it('respects the selected prospect filter and rejects invalid filters', async () => {
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const rows = url.pathname.endsWith('/leads') ? [
        { ...leads[500], id: 'one', source: 'Prospecting' }, { ...leads[500], id: 'two', source: 'referral' },
      ] : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const response = await GET(new NextRequest('http://localhost/api/leads/opportunities?audience=prospects'));
  expect(await response.json()).toMatchObject({ total: 1, items: [{ lead_id: 'one' }] });
  expect((await GET(new NextRequest('http://localhost/api/leads/opportunities?audience=invalid'))).status).toBe(400);
});
it('filters reviewed evidence, displays it when requested, and reopens changed evidence', async () => {
  const lead = { ...leads[500], id: 'one' };
  const suggestion = leadOpportunities([lead], [])[0].suggestions[0];
  let evidenceKey = suggestion.evidence_key;
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const rows = url.pathname.endsWith('/leads') ? [lead] : url.pathname.endsWith('/lead_opportunity_decisions')
        ? [{ lead_id: lead.id, suggestion_type: suggestion.type, evidence_key: evidenceKey,
          disposition: 'reviewed', notes: '', revision: 1 }] : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  expect(await (await GET(new NextRequest('http://localhost/api/leads/opportunities'))).json()).toMatchObject({ total: 0 });
  expect(await (await GET(new NextRequest('http://localhost/api/leads/opportunities?include_closed=true'))).json())
    .toMatchObject({ total: 1, items: [{ suggestions: [{ decision: { disposition: 'reviewed' } }] }] });
  evidenceKey = '0'.repeat(64);
  expect(await (await GET(new NextRequest('http://localhost/api/leads/opportunities'))).json())
    .toMatchObject({ total: 1, items: [{ suggestions: [{ decision: null, decision_revision: 1 }] }] });
});
