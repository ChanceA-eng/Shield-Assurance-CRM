import { describe, expect, it } from 'vitest';
import { retentionOpportunities, applyRetentionDecisions, openRetentionSuggestions, type RetentionPolicy, type RetentionDecision } from './retention-opportunities';

const now = new Date('2026-07-01T18:00:00Z');
const accounts = [{ id: 'a', full_name: 'Example client', account_type: 'personal' }];
function policy(line: string, changes: Partial<RetentionPolicy> = {}): RetentionPolicy {
  return { id: line, client_id: 'a', line_of_business: line, status: 'active', effective_date: '2026-01-01',
    expiration_date: '2026-12-31', renewal_date: null, ...changes };
}
const suggestions = (policies: RetentionPolicy[]) => retentionOpportunities(accounts, policies, now)[0]?.suggestions.map((item) => item.type) ?? [];

describe('retention suggestions', () => {
  it('identifies actionable recorded home and BOP evidence without claiming coverage gaps', () => {
    const [item] = retentionOpportunities(accounts, [policy('Homeowners Insurance'), policy('Business Owners Policy')], now);
    expect(item.suggestions.map((entry) => entry.type)).toEqual(['home_auto', 'bop_workers_comp', 'personal_umbrella', 'commercial_umbrella']);
    expect(item.suggestions.every((entry) => entry.evidence.includes('recorded in the CRM'))).toBe(true);
    expect(item.suggestions[0].question).toContain('coverage elsewhere');
  });
  it('suppresses suggestions for complementary policies, including scheduled or uncertain records', () => {
    expect(suggestions([policy('Home'), policy('Personal Auto'), policy('BOP'), policy("Workers' Compensation"),
      policy('Personal Umbrella'), policy('Commercial Umbrella')])).toEqual([]);
    expect(suggestions([policy('Home'), policy('Auto', { effective_date: '2027-01-01', expiration_date: '2027-12-31' })])).toEqual(['personal_umbrella']);
    expect(suggestions([policy('Home'), policy('Auto', { effective_date: null, expiration_date: null })])).toEqual(['personal_umbrella']);
  });
  it('uses the lifecycle dates and statuses and ignores expired complementary coverage', () => {
    expect(suggestions([policy('Home', { effective_date: '2026-08-01' }), policy('BOP', { status: 'cancelled' })])).toEqual([]);
    expect(suggestions([policy('Home', { expiration_date: '2026-06-30' })])).toEqual([]);
    expect(suggestions([policy('Home'), policy('Auto', { expiration_date: '2026-06-30' })])).toEqual(['home_auto', 'personal_umbrella']);
    expect(suggestions([policy('Home', { expiration_date: null, renewal_date: '2026-12-31', status: 'issued' })])).toEqual(['home_auto', 'personal_umbrella']);
  });
  it('does not confuse commercial auto or ambiguous business lines with the explicitly supported types', () => {
    expect(suggestions([policy('Home'), policy('Commercial Auto')])).toEqual(['home_auto', 'bop_workers_comp', 'personal_umbrella', 'commercial_umbrella']);
    expect(suggestions([policy('Business Insurance'), policy('Home and Auto')])).toEqual([]);
    expect(suggestions([policy('BOP'), policy('WC')])).toEqual(['commercial_umbrella']);
    expect(retentionOpportunities([{ id: 'a', full_name: 'Unknown' }], [policy('Auto')], now)).toEqual([]);
    expect(retentionOpportunities([{ id: 'a', full_name: 'Unknown' }], [policy('Auto'), policy('Home')], now)[0]
      .suggestions.map((entry) => entry.type)).not.toContain('home_auto');
    expect(retentionOpportunities([{ id: 'a', full_name: 'Unknown' }], [policy('Auto Insurance')], now)).toEqual([]);
  });
  it('groups suggestions per matching account and excludes unrelated policies', () => {
    const result = retentionOpportunities([...accounts, { id: 'b', full_name: 'Other' }],
      [policy('Home'), policy('BOP'), policy('BOP', { client_id: 'missing' })], now);
    expect(result).toHaveLength(1);
    expect(result[0].suggestions).toHaveLength(4);
  });
  it('suggests auto-only home options and uses recorded commercial assets', () => {
    expect(suggestions([policy('Auto')])).toEqual(['auto_home', 'personal_umbrella']);
    const result = retentionOpportunities([{ id: 'a', full_name: 'Business', account_type: 'commercial' }],
      [policy('General Liability')], now, [{ client_id: 'a', asset_type: 'vehicle' }, { client_id: 'a', asset_type: 'equipment' }]);
    expect(result[0].suggestions.map((entry) => entry.type)).toEqual([
      'bop_workers_comp', 'commercial_property', 'commercial_auto', 'inland_marine', 'commercial_umbrella',
    ]);
    expect(retentionOpportunities([{ id: 'a', full_name: 'Business', account_type: 'commercial' }], [], now,
      [{ client_id: 'a', asset_type: 'vehicle' }, { client_id: 'a', asset_type: 'equipment' }])).toEqual([]);
  });
  it('suppresses closed decisions until relevant evidence changes, while preserving the previous version', () => {
    const original = retentionOpportunities(accounts, [policy('Home')], now);
    const suggestion = original[0].suggestions.find((entry) => entry.type === 'home_auto');
    expect(suggestion).toBeDefined();
    if (!suggestion) throw new Error('Expected home opportunity');
    const decision: RetentionDecision = { account_id: 'a', suggestion_type: suggestion.type, evidence_key: suggestion.evidence_key,
      disposition: 'outside_coverage', notes: '', assigned_to: 'agent', revision: 3 };
    const closed = applyRetentionDecisions(original, [decision]);
    expect(openRetentionSuggestions(closed[0].suggestions).map((entry) => entry.type)).not.toContain('home_auto');
    const changed = retentionOpportunities(accounts, [policy('Home', { id: 'new-home' })], now);
    const reopened = applyRetentionDecisions(changed, [decision])[0].suggestions.find((entry) => entry.type === 'home_auto');
    expect(reopened).toMatchObject({ decision: null, decision_revision: 3 });
    expect(openRetentionSuggestions(reopened ? [reopened] : [])).toHaveLength(1);
    const unrelated = retentionOpportunities(accounts, [policy('Home'), policy('Commercial Umbrella')], now);
    expect(applyRetentionDecisions(unrelated, [decision])[0].suggestions.find((entry) => entry.type === 'home_auto')?.decision).not.toBeNull();
  });
});
