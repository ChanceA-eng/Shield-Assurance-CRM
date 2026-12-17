import { describe, expect, it } from 'vitest';
import { retentionOpportunities, applyRetentionDecisions, openRetentionSuggestions, reprioritizeRetentionOpportunity, type RetentionPolicy, type RetentionDecision } from './retention-opportunities';

const now = new Date('2026-07-01T18:00:00Z');
const accounts = [{ id: 'a', full_name: 'Example client', account_type: 'personal' }];
function policy(line: string, changes: Partial<RetentionPolicy> = {}): RetentionPolicy {
  return { id: line, client_id: 'a', line_of_business: line, status: 'active', effective_date: '2026-01-01',
    expiration_date: '2026-12-31', renewal_date: null, ...changes };
}
const suggestions = (policies: RetentionPolicy[]) => openRetentionSuggestions(retentionOpportunities(accounts, policies, now)[0]?.suggestions ?? [])
  .map((item) => item.type);

describe('retention suggestions', () => {
  it('uses business profile employees rather than recommending workers compensation to every business', () => {
    const business = { id: 'a', full_name: 'Business', account_type: 'commercial' };
    const liability = [policy('General Liability')];
    expect(retentionOpportunities([business], liability, now)[0].suggestions.map((item) => item.type))
      .toEqual(['single_policy_review']);
    const staffed = { ...business, intake_details: { answers: { business: { employees: '3', business_type: 'Plumbing' } } } };
    const review = retentionOpportunities([staffed], liability, now)[0].suggestions.find((item) => item.type === 'bop_workers_comp');
    expect(review?.evidence).toContain('3 employees');
    expect(review?.evidence).toContain('Plumbing');
    const changed = retentionOpportunities([{ ...staffed, intake_details: { answers: { business: { employees: '5' } } } }], liability, now)[0]
      .suggestions.find((item) => item.type === 'bop_workers_comp');
    expect(changed?.evidence_key).not.toBe(review?.evidence_key);
    const unknownStaff = { ...business, intake_details: { answers: { business: { employees: '0 - 10' } } } };
    expect(retentionOpportunities([unknownStaff], liability, now)[0].suggestions.map((item) => item.type))
      .not.toContain('bop_workers_comp');
  });
  it('does not treat a personal vehicle as a business vehicle on a personal account', () => {
    const [item] = retentionOpportunities(accounts, [policy('Home'), policy('BOP')], now,
      [{ id: 'vehicle', client_id: 'a', asset_type: 'vehicle', details: { year: '2021', make: 'Example', model: 'Car', vin: 'private' } }]);
    expect(item.suggestions.find((entry) => entry.type === 'home_auto')?.evidence).toContain('2021 Example Car');
    expect(item.suggestions.find((entry) => entry.type === 'home_auto')?.evidence).not.toContain('private');
    expect(item.suggestions.map((entry) => entry.type)).not.toContain('commercial_auto');
  });
  it('identifies actionable recorded home and BOP evidence without claiming coverage gaps', () => {
    const [item] = retentionOpportunities([{ ...accounts[0], intake_details: { answers: { business: { employees: '3' } } } }],
      [policy('Homeowners Insurance'), policy('Business Owners Policy')], now, [{ client_id: 'a', asset_type: 'vehicle' }]);
    expect(item.suggestions.map((entry) => entry.type)).toEqual(['home_auto', 'bop_workers_comp']);
    expect(item.suggestions.every((entry) => entry.evidence.includes('recorded in the CRM'))).toBe(true);
    expect(item.suggestions[0].question).toContain('coverage elsewhere');
  });
  it('suppresses suggestions for complementary policies, including scheduled or uncertain records', () => {
    expect(suggestions([policy('Home'), policy('Personal Auto'), policy('BOP'), policy("Workers' Compensation"),
      policy('Personal Umbrella'), policy('Commercial Umbrella')])).toEqual([]);
    expect(suggestions([policy('Home'), policy('Auto', { effective_date: '2027-01-01', expiration_date: '2027-12-31' })])).toEqual(['single_policy_review']);
    expect(suggestions([policy('Home'), policy('Auto', { effective_date: null, expiration_date: null })])).toEqual([]);
  });
  it('uses the lifecycle dates and statuses and ignores expired complementary coverage', () => {
    expect(suggestions([policy('Home', { effective_date: '2026-08-01' }), policy('BOP', { status: 'cancelled' })])).toEqual([]);
    expect(suggestions([policy('Home', { expiration_date: '2026-06-30' })])).toEqual(['single_policy_review']);
    expect(suggestions([policy('Home'), policy('Auto', { expiration_date: '2026-06-30' })])).toEqual(['single_policy_review']);
    expect(suggestions([policy('Home', { expiration_date: null, renewal_date: '2026-12-31', status: 'issued' })])).toEqual(['single_policy_review']);
  });
  it('does not confuse commercial auto or ambiguous business lines with the explicitly supported types', () => {
    expect(suggestions([policy('Home'), policy('Commercial Auto')])).toEqual([]);
    expect(suggestions([policy('Business Insurance'), policy('Home and Auto')])).toEqual([]);
    expect(suggestions([policy('BOP'), policy('WC')])).toEqual([]);
    expect(retentionOpportunities([{ id: 'a', full_name: 'Unknown' }], [policy('Auto')], now)[0].suggestions
      .map((entry) => entry.type)).toEqual(['single_policy_review']);
    expect(retentionOpportunities([{ id: 'a', full_name: 'Unknown' }], [policy('Auto'), policy('Home')], now)
      .flatMap((item) => item.suggestions.map((entry) => entry.type))).not.toContain('home_auto');
    expect(retentionOpportunities([{ id: 'a', full_name: 'Unknown' }], [policy('Auto Insurance')], now)[0].suggestions
      .map((entry) => entry.type)).toEqual(['single_policy_review']);
  });
  it('flags single policy records without assuming their coverage or status', () => {
    const unknownAccount = [{ id: 'a', full_name: 'Unknown' }];
    for (const changes of [{}, { status: 'cancelled' }, { effective_date: null, expiration_date: null }]) {
      const [result] = retentionOpportunities(unknownAccount, [policy('Auto', changes)], now);
      expect(result.recorded_policy_count).toBe(1);
      expect(result.suggestions[0]).toMatchObject({ type: 'single_policy_review' });
      expect(result.suggestions[0].question).toContain('existing coverage');
      expect(result.suggestions[0].evidence).toContain('Verify');
    }
    const [withHistory] = retentionOpportunities(unknownAccount,
      [policy('Auto'), policy('Auto', { id: 'old', status: 'expired', expiration_date: '2025-12-31' })], now);
    expect(withHistory.suggestions[0].evidence).toContain('potentially current');
    expect(retentionOpportunities(unknownAccount, [policy('Auto'), policy('Auto', { id: 'second' })], now)).toEqual([]);
  });
  it('respects decisions on single-policy reviews and reopens them when policy evidence changes', () => {
    const unknownAccount = [{ id: 'a', full_name: 'Unknown' }];
    const original = retentionOpportunities(unknownAccount, [policy('Auto')], now);
    const suggestion = original[0].suggestions[0];
    const decision: RetentionDecision = { account_id: 'a', suggestion_type: suggestion.type, evidence_key: suggestion.evidence_key,
      disposition: 'reviewed', notes: '', assigned_to: 'agent', revision: 1 };
    expect(openRetentionSuggestions(applyRetentionDecisions(original, [decision])[0].suggestions)).toHaveLength(0);
    const changed = retentionOpportunities(unknownAccount, [policy('Auto', { expiration_date: null })], now);
    expect(openRetentionSuggestions(applyRetentionDecisions(changed, [decision])[0].suggestions)).toHaveLength(1);
  });
  it('offers broad discovery after specific single-policy reviews close, without duplicating open reviews', () => {
    const vehicle = { id: 'vehicle', client_id: 'a', asset_type: 'vehicle' };
    const [original] = retentionOpportunities(accounts, [policy('Home')], now, [vehicle]);
    expect(openRetentionSuggestions(original.suggestions).map((item) => item.type))
      .toEqual(['home_auto']);
    const decisions: RetentionDecision[] = original.suggestions
      .filter((item) => item.type !== 'single_policy_review')
      .map((item) => ({ account_id: 'a', suggestion_type: item.type, evidence_key: item.evidence_key,
        disposition: 'reviewed', notes: '', assigned_to: 'agent', revision: 1 }));
    const afterSpecific = applyRetentionDecisions([original], decisions)[0];
    expect(openRetentionSuggestions(afterSpecific.suggestions).map((item) => item.type)).toEqual(['single_policy_review']);
    const fallback = afterSpecific.suggestions.find((item) => item.type === 'single_policy_review');
    if (!fallback) throw new Error('Expected single-policy discovery');
    const afterAll = applyRetentionDecisions([original], [...decisions, { account_id: 'a', suggestion_type: fallback.type,
      evidence_key: fallback.evidence_key, disposition: 'reviewed', notes: '', assigned_to: 'agent', revision: 1 }])[0];
    expect(openRetentionSuggestions(afterAll.suggestions)).toEqual([]);
    const reopened = applyRetentionDecisions(retentionOpportunities(accounts, [policy('Home')], now,
      [vehicle, { id: 'vehicle-2', client_id: 'a', asset_type: 'vehicle' }]), decisions)[0];
    expect(openRetentionSuggestions(reopened.suggestions).map((item) => item.type)).toEqual(['home_auto', 'personal_umbrella']);
  });
  it('groups suggestions per matching account and excludes unrelated policies', () => {
    const result = retentionOpportunities([...accounts, { id: 'b', full_name: 'Other' }],
      [policy('Home'), policy('BOP'), policy('BOP', { client_id: 'missing' })], now,
      [{ client_id: 'a', asset_type: 'vehicle' }]);
    expect(result).toHaveLength(1);
    expect(result[0].suggestions).toHaveLength(1);
  });
  it('suggests auto-only home options and uses recorded commercial assets', () => {
    expect(suggestions([policy('Auto')])).toEqual(['single_policy_review']);
    const result = retentionOpportunities([{ id: 'a', full_name: 'Business', account_type: 'commercial' }],
      [policy('General Liability')], now, [{ client_id: 'a', asset_type: 'vehicle' }, { client_id: 'a', asset_type: 'equipment' }]);
    expect(openRetentionSuggestions(result[0].suggestions).map((entry) => entry.type)).toEqual([
      'commercial_auto', 'inland_marine',
    ]);
    expect(retentionOpportunities([{ id: 'a', full_name: 'Business', account_type: 'commercial' }], [], now,
      [{ client_id: 'a', asset_type: 'vehicle' }, { client_id: 'a', asset_type: 'equipment' }])).toEqual([]);
  });
  it('uses recorded assets as evidence and reopens the relevant review when they change', () => {
    const original = retentionOpportunities(accounts, [policy('Home')], now,
      [{ id: 'v1', client_id: 'a', asset_type: 'vehicle' }]);
    const home = original[0].suggestions.find((entry) => entry.type === 'home_auto');
    if (!home) throw new Error('Expected home opportunity');
    const decision: RetentionDecision = { account_id: 'a', suggestion_type: home.type, evidence_key: home.evidence_key,
      disposition: 'reviewed', notes: '', assigned_to: 'agent', revision: 1 };
    const changed = retentionOpportunities(accounts, [policy('Home')], now,
      [{ id: 'v1', client_id: 'a', asset_type: 'vehicle' }, { id: 'v2', client_id: 'a', asset_type: 'vehicle' }]);
    const review = applyRetentionDecisions(changed, [decision])[0].suggestions.find((entry) => entry.type === 'home_auto');
    expect(review?.evidence).toContain('2 vehicles are recorded');
    expect(review?.decision).toBeNull();
    expect(changed[0].recorded_assets.vehicles).toBe(2);
  });
  it('prioritizes actual upcoming renewals and then recorded exposures without inventing a likelihood', () => {
    const clients = [{ id: 'a', full_name: 'Alpha' }, { id: 'b', full_name: 'Beta' }, { id: 'c', full_name: 'Charlie' }];
    const result = retentionOpportunities(clients, [
      policy('Auto', { client_id: 'a' }), policy('Auto', { id: 'b', client_id: 'b' }),
      policy('Auto', { id: 'c', client_id: 'c', expiration_date: '2026-07-20', renewal_date: '2026-07-20' }),
    ], now, [{ id: 'asset', client_id: 'b', asset_type: 'vehicle' }]);
    expect(result.map((item) => item.account_id)).toEqual(['c', 'b', 'a']);
    expect(result.map((item) => item.priority.reason)).toEqual(['Renewal in 19 days', 'Recorded assets to review', 'Needs discovery']);
    expect(result[1].suggestions[0].evidence).toContain('1 vehicle');
  });
  it('only prioritizes evidence relevant to the visible recommendations', () => {
    const [item] = retentionOpportunities(accounts, [policy('Home')], now,
      [{ id: 'vehicle', client_id: 'a', asset_type: 'vehicle' }]);
    expect(item.priority.reason).toBe('Recorded assets to review');
    const home = item.suggestions.find((entry) => entry.type === 'home_auto');
    if (!home) throw new Error('Expected home opportunity');
    const decision: RetentionDecision = { account_id: 'a', suggestion_type: home.type, evidence_key: home.evidence_key,
      disposition: 'outside_coverage', notes: '', assigned_to: 'agent', revision: 1 };
    const [reviewed] = applyRetentionDecisions([item], [decision]);
    const open = reprioritizeRetentionOpportunity({ ...reviewed, suggestions: openRetentionSuggestions(reviewed.suggestions) });
    expect(open.suggestions.map((entry) => entry.type)).toEqual(['single_policy_review']);
    expect(open.priority.reason).toBe('Recorded assets to review');
  });
  it('suppresses closed decisions until relevant evidence changes, while preserving the previous version', () => {
    const assets = [{ id: 'v1', client_id: 'a', asset_type: 'vehicle' }];
    const original = retentionOpportunities(accounts, [policy('Home')], now, assets);
    const suggestion = original[0].suggestions.find((entry) => entry.type === 'home_auto');
    expect(suggestion).toBeDefined();
    if (!suggestion) throw new Error('Expected home opportunity');
    const decision: RetentionDecision = { account_id: 'a', suggestion_type: suggestion.type, evidence_key: suggestion.evidence_key,
      disposition: 'outside_coverage', notes: '', assigned_to: 'agent', revision: 3 };
    const closed = applyRetentionDecisions(original, [decision]);
    expect(openRetentionSuggestions(closed[0].suggestions).map((entry) => entry.type)).not.toContain('home_auto');
    const changed = retentionOpportunities(accounts, [policy('Home', { id: 'new-home' })], now, assets);
    const reopened = applyRetentionDecisions(changed, [decision])[0].suggestions.find((entry) => entry.type === 'home_auto');
    expect(reopened).toMatchObject({ decision: null, decision_revision: 3 });
    expect(openRetentionSuggestions(reopened ? [reopened] : [])).toHaveLength(1);
    const unrelated = retentionOpportunities(accounts, [policy('Home'), policy('Commercial Umbrella')], now, assets);
    expect(applyRetentionDecisions(unrelated, [decision])[0].suggestions.find((entry) => entry.type === 'home_auto')?.decision).not.toBeNull();
  });
});
