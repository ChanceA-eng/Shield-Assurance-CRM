import { createClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leadOpportunityBook, leadOpportunityDecisions } from './lead-opportunity-book';
import { applyLeadDecisions, leadOpportunities, type OpportunityLead } from './lead-opportunities';
import { retentionBook, retentionDecisions } from './retention-book';
import { applyRetentionDecisions, retentionOpportunities, type RetentionAccount, type RetentionPolicy } from './retention-opportunities';
import { sharedOpportunityBook, type SharedOpportunityDecision } from './shared-opportunity-book';

vi.mock('./lead-opportunity-book', () => ({ leadOpportunityBook: vi.fn(), leadOpportunityDecisions: vi.fn() }));
vi.mock('./retention-book', () => ({ retentionBook: vi.fn(), retentionDecisions: vi.fn() }));
const now = new Date('2026-07-01T12:00:00Z');
const actor = 'actor';
const access = { mode: 'legacy' as const, policyAdmin: true };
const account: RetentionAccount = { id: 'account', full_name: 'Example', account_type: 'commercial' };
const lead: OpportunityLead = { id: 'lead', full_name: 'Example', account_id: account.id, primary_coverage: 'General liability',
  line_of_business: 'commercial', form_payload: { agent_intake: { kind: 'commercial', answers: { coverages: ['gl'] } } } };
const policies: RetentionPolicy[] = [{ id: 'policy', client_id: account.id, line_of_business: 'General liability',
  status: 'active', effective_date: '2026-01-01', expiration_date: '2026-12-31', renewal_date: null }];
const accountAssets = [{ id: 'vehicle', client_id: account.id, asset_type: 'vehicle' }];
const leadAssets = [{ id: 'vehicle', lead_id: lead.id, client_id: account.id, asset_type: 'vehicle' }];
let rows: SharedOpportunityDecision[];
let requests: string[];
const db = createClient('https://example.supabase.co', 'test-key', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: async (input) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    requests.push(url.pathname);
    return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
  } },
});

beforeEach(() => {
  requests = [];
  vi.mocked(retentionBook).mockResolvedValue({ accounts: [account], policies, assets: accountAssets });
  vi.mocked(leadOpportunityBook).mockResolvedValue({ leads: [lead], assets: leadAssets,
    visibleAccounts: new Map([[account.id, account.full_name]]), linkedAccountAssetsLimited: false });
  vi.mocked(leadOpportunityDecisions).mockResolvedValue({ decisions: [], warning: null });
  vi.mocked(retentionDecisions).mockResolvedValue({ decisions: [], warning: null });
  const leadEvidence = leadOpportunities([lead], leadAssets, now)[0].suggestions.find((item) => item.type === 'commercial_auto')!.evidence_key;
  const accountEvidence = retentionOpportunities([account], policies, now, accountAssets)[0].suggestions
    .find((item) => item.type === 'commercial_auto')!.evidence_key;
  rows = [{ lead_id: lead.id, account_id: account.id, lead_type: 'commercial_auto', account_type: 'commercial_auto',
    lead_evidence: leadEvidence, account_evidence: accountEvidence, lead_revision: null, account_revision: null,
    disposition: 'reviewed', notes: 'Confirmed', revision: 1, updated_by: actor }];
});

describe('shared decisions', () => {
  it('applies one current decision to both matching opportunities', async () => {
    const shared = await sharedOpportunityBook(db, actor, access, [account.id], now);
    expect(shared.items).toHaveLength(1);
    const leadResult = applyLeadDecisions(leadOpportunities([lead], leadAssets, now), [], true, shared.items);
    const accountResult = applyRetentionDecisions(retentionOpportunities([account], policies, now, accountAssets), [], shared.items);
    expect(leadResult[0].suggestions.find((item) => item.type === 'commercial_auto')?.decision)
      .toMatchObject({ disposition: 'reviewed', notes: 'Confirmed' });
    expect(accountResult[0].suggestions.find((item) => item.type === 'commercial_auto')?.decision)
      .toMatchObject({ disposition: 'reviewed', notes: 'Confirmed' });
    expect(applyLeadDecisions(leadOpportunities([lead], leadAssets, now), [], false, shared.items)[0].suggestions
      .some((item) => item.type === 'commercial_auto')).toBe(false);
  });
  it('reopens both sides when shared evidence changes and flags changed local revisions', async () => {
    rows[0].account_evidence = '0'.repeat(64);
    let shared = await sharedOpportunityBook(db, actor, access, [account.id], now);
    expect(shared.items[0]).toMatchObject({ decision: null, supersedesLocal: true, conflict: false });
    rows[0].lead_revision = 1;
    shared = await sharedOpportunityBook(db, actor, access, [account.id], now);
    expect(shared.items[0]).toMatchObject({ decision: null, supersedesLocal: false, conflict: true });
  });
  it('reopens a shared decision invalidated by a lead merge', async () => {
    rows[0].invalidated_by_merge_at = '2026-07-01T12:00:00Z';
    const shared = await sharedOpportunityBook(db, actor, access, [account.id], now);
    expect(shared.items[0]).toMatchObject({ decision: null, supersedesLocal: true, conflict: false });
  });
  it('does not read linked records without access to both record types', async () => {
    const result = await sharedOpportunityBook(db, actor, { mode: 'restricted', grants: { 'leads.view': 'agency' } }, [account.id], now);
    expect(result.items).toEqual([]);
    expect(requests).toEqual([]);
  });
  it('keeps the account review open until all matching leads agree', async () => {
    const second = { ...lead, id: 'lead-two' };
    const bothAssets = [...leadAssets, { ...leadAssets[0], lead_id: second.id }];
    vi.mocked(leadOpportunityBook).mockResolvedValue({ leads: [lead, second], assets: bothAssets,
      visibleAccounts: new Map([[account.id, account.full_name]]), linkedAccountAssetsLimited: false });
    let shared = await sharedOpportunityBook(db, actor, access, [account.id], now);
    let result = applyRetentionDecisions(retentionOpportunities([account], policies, now, accountAssets), [], shared.items);
    let suggestion = result[0].suggestions.find((entry) => entry.type === 'commercial_auto');
    expect(suggestion).toMatchObject({ decision: null, sharedConflict: true, sharedReviews: expect.any(Array) });
    rows.push({ ...rows[0], lead_id: second.id });
    shared = await sharedOpportunityBook(db, actor, access, [account.id], now);
    result = applyRetentionDecisions(retentionOpportunities([account], policies, now, accountAssets), [], shared.items);
    suggestion = result[0].suggestions.find((entry) => entry.type === 'commercial_auto');
    expect(suggestion?.decision).toMatchObject({ disposition: 'reviewed', notes: 'Confirmed' });
    rows[1].notes = 'Different outcome';
    shared = await sharedOpportunityBook(db, actor, access, [account.id], now);
    result = applyRetentionDecisions(retentionOpportunities([account], policies, now, accountAssets), [], shared.items);
    expect(result[0].suggestions.find((entry) => entry.type === 'commercial_auto'))
      .toMatchObject({ decision: null, sharedConflict: true });
  });
});
