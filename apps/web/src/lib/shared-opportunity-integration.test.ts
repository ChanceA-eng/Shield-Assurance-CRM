import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as getLeads } from '../app/api/leads/opportunities/route';
import { POST as saveShared } from '../app/api/leads/opportunities/shared-decisions/route';
import { GET as getRetention } from '../app/api/retention/route';
import { GET as getRenewals } from '../app/api/retention/renewals/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./automation-settings', () => ({ getAgencyTimeZone: vi.fn().mockResolvedValue('America/Phoenix') }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const leadId = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
const accountId = '55555555-5555-4555-8555-555555555555';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const lead = { id: leadId, full_name: 'Synthetic lead', account_id: accountId, primary_coverage: 'General liability',
  line_of_business: 'commercial', source: 'referral', agent_user_id: actor, csr_user_id: null,
  form_payload: { agent_intake: { kind: 'commercial', answers: { coverages: ['gl'] } } } };
const account = { id: accountId, full_name: 'Synthetic account', account_type: 'commercial', agent_user_id: actor, csr_user_id: null };
const policies = [{ id: 'policy', client_id: accountId, line_of_business: 'General liability', status: 'active',
  effective_date: '2026-01-01', expiration_date: '2026-08-31', renewal_date: null }];
let asset = { id: 'vehicle', lead_id: leadId, client_id: accountId, asset_type: 'vehicle', updated_at: '2026-01-01T00:00:00Z' };
let shared: Record<string, unknown> | null;
let localRevision: number | null;
let accesses: string[];

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-07-01T18:00:00Z'));
  shared = null; localRevision = null; accesses = [];
  asset = { ...asset, updated_at: '2026-01-01T00:00:00Z' };
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: true } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const table = url.pathname.split('/').pop() ?? '';
      accesses.push(table);
      let data: unknown;
      if (table === 'save_shared_opportunity_decision') {
        const body = JSON.parse(String(init?.body));
        shared = { lead_id: body.p_lead_id, account_id: body.p_account_id, lead_type: body.p_lead_type,
          account_type: body.p_account_type, lead_evidence: body.p_lead_evidence, account_evidence: body.p_account_evidence,
          lead_revision: body.p_lead_revision, account_revision: body.p_account_revision, revision: 1,
          disposition: body.p_disposition, notes: body.p_notes, updated_by: actor };
        data = { id: 'shared', revision: 1 };
      } else if (table === 'retention_center_settings') data = { premium_percent: 10, premium_dollars: null, revision: 1 };
      else if (table === 'leads') data = [lead];
      else if (table === 'clients') data = [account];
      else if (table === 'client_assets') data = [asset];
      else if (table === 'policies') data = policies;
      else if (table === 'lead_opportunity_decisions') data = localRevision === null ? [] : [{
        lead_id: leadId, suggestion_type: 'commercial_auto', evidence_key: '0'.repeat(64),
        disposition: 'follow_up', notes: '', revision: localRevision,
      }];
      else if (table === 'shared_opportunity_decisions') data = shared ? [shared] : [];
      else data = [];
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
afterEach(() => vi.useRealTimers());

it('saves once, shows the same decision on both sides, then reopens changed evidence', async () => {
  const initial = await (await getLeads(new NextRequest('http://localhost/api/leads/opportunities?include_closed=true'))).json();
  const suggestion = initial.items[0].suggestions.find((entry: { type: string }) => entry.type === 'commercial_auto');
  expect(suggestion.shared.canEdit).toBe(true);
  const initialRenewals = await (await getRenewals(new NextRequest('http://localhost/api/retention/renewals'))).json();
  expect(initialRenewals.items[0].suggestions.some((entry: { type: string }) => entry.type === 'commercial_auto')).toBe(true);
  const link = suggestion.shared;
  const saved = await saveShared(new NextRequest('http://localhost/api/leads/opportunities/shared-decisions', {
    method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ lead_id: leadId, account_id: accountId, lead_type: link.match.leadType,
      lead_evidence: link.match.leadEvidence, account_evidence: link.match.accountEvidence,
      lead_revision: link.leadRevision, account_revision: link.accountRevision, revision: link.revision,
      disposition: 'reviewed', notes: 'Confirmed' }),
  }));
  expect(saved.status).toBe(200);
  const leadResult = await (await getLeads(new NextRequest('http://localhost/api/leads/opportunities?include_closed=true'))).json();
  const accountResult = await (await getRetention(new NextRequest('http://localhost/api/retention?include_closed=true'))).json();
  expect(leadResult.items[0].suggestions.find((entry: { type: string }) => entry.type === 'commercial_auto').decision)
    .toMatchObject({ disposition: 'reviewed', notes: 'Confirmed' });
  expect(accountResult.items[0].suggestions.find((entry: { type: string }) => entry.type === 'commercial_auto').decision)
    .toMatchObject({ disposition: 'reviewed', notes: 'Confirmed' });
  const reviewedRenewals = await (await getRenewals(new NextRequest('http://localhost/api/retention/renewals'))).json();
  expect(reviewedRenewals.items[0].suggestions.some((entry: { type: string }) => entry.type === 'commercial_auto')).toBe(false);
  asset = { ...asset, updated_at: '2026-02-01T00:00:00Z' };
  const changedLead = await (await getLeads(new NextRequest('http://localhost/api/leads/opportunities?include_closed=true'))).json();
  const changedAccount = await (await getRetention(new NextRequest('http://localhost/api/retention?include_closed=true'))).json();
  expect(changedLead.items[0].suggestions.find((entry: { type: string }) => entry.type === 'commercial_auto').decision).toBeNull();
  expect(changedAccount.items[0].suggestions.find((entry: { type: string }) => entry.type === 'commercial_auto').decision).toBeNull();
  const changedRenewals = await (await getRenewals(new NextRequest('http://localhost/api/retention/renewals'))).json();
  expect(changedRenewals.items[0].suggestions.some((entry: { type: string }) => entry.type === 'commercial_auto')).toBe(true);
  localRevision = 1;
  const conflict = await (await getLeads(new NextRequest('http://localhost/api/leads/opportunities?include_closed=true'))).json();
  expect(conflict.items[0].suggestions.find((entry: { type: string }) => entry.type === 'commercial_auto').shared.conflict).toBe(true);
});

it('does not fetch linked account decisions for a lead-only user', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null,
    teamAccess: { mode: 'restricted', grants: { 'leads.view': 'agency' } } });
  const response = await getLeads(new NextRequest('http://localhost/api/leads/opportunities'));
  expect(response.status).toBe(200);
  expect(accesses).not.toContain('shared_opportunity_decisions');
  expect(accesses).not.toContain('retention_opportunity_decisions');
});
