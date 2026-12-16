import { describe, expect, it } from 'vitest';
import { centerRows, compareRenewal, retentionSummary, type CenterPolicy, type CenterReview, type RenewalOffer, DEFAULT_RETENTION_RISK } from './retention-center';
import { retentionOpportunities } from './retention-opportunities';
import { summarizePremiums } from './retention-premium';

const now = new Date('2026-07-01T18:00:00Z');
const accounts = [{ id: 'a', full_name: 'Example' }];
function policy(changes: Partial<CenterPolicy> = {}): CenterPolicy {
  return { id: 'p', client_id: 'a', insured_name: 'Example', carrier: 'Carrier', policy_number: 'P1',
    line_of_business: 'Home', status: 'active', premium: 1000, effective_date: '2025-07-01',
    expiration_date: '2026-07-01', renewal_date: '2026-07-01', prior_policy_id: null, ...changes };
}
const next = (changes: Partial<CenterPolicy> = {}): CenterPolicy => policy({ id: 'next', premium: 1100,
  effective_date: '2026-07-01', expiration_date: '2027-07-01', renewal_date: '2027-07-01',
  prior_policy_id: 'p', ...changes });
const rows = (policies: CenterPolicy[], view: 'renewals' | 'overdue' = 'renewals', reviews: CenterReview[] = []) =>
  centerRows(accounts, policies, reviews, [], view, now, 'America/Phoenix');

describe('retention center', () => {
  it('counts complete renewal groups and distinct sales clients outside the 90-day window', () => {
    const clients = [{ id: 'a', full_name: 'Renewing' }, { id: 'b', full_name: 'Sales' }];
    const policies = [policy(), policy({ id: 'last', renewal_date: '2026-09-29', expiration_date: '2026-09-29' }),
      policy({ id: 'outside', client_id: 'b', renewal_date: '2026-09-30', expiration_date: '2026-09-30' }),
      policy({ id: 'overdue', renewal_date: '2026-06-30', expiration_date: '2026-06-30' }), next()];
    const opportunities = retentionOpportunities(clients, policies, now, [], []);
    const upcoming = centerRows(clients, policies, [], opportunities, 'renewals', now, 'America/Phoenix');
    const overdue = centerRows(clients, policies, [], opportunities, 'overdue', now, 'America/Phoenix');
    expect(retentionSummary(upcoming, overdue, opportunities, true, true, true, true)).toEqual({
      renewing_policies: 2, renewing_clients: 1, high_premium_clients: 1,
      sales_clients_without_renewal: 1, overdue_policies: 1,
    });
    expect(retentionSummary(upcoming, overdue, opportunities, false, false, true, false)).toMatchObject({
      sales_clients_without_renewal: null, overdue_policies: null, high_premium_clients: null,
    });
  });
  it('includes both boundaries and groups policies by account', () => {
    const result = rows([policy(), policy({ id: 'last', expiration_date: '2026-09-29', renewal_date: '2026-09-29' }),
      policy({ id: 'later', expiration_date: '2026-09-30', renewal_date: '2026-09-30' })]);
    expect(result).toHaveLength(1);
    expect(result[0].renewals.map((entry) => entry.policy.id)).toEqual(['p', 'last']);
    expect(result[0].renewals.map((entry) => entry.days_remaining)).toEqual([0, 90]);
    expect(result[0].active_policies).toBe(3);
  });
  it('uses the agency date and separates overdue policies', () => {
    const entry = policy({ expiration_date: '2026-06-30', renewal_date: '2026-06-30' });
    expect(rows([entry])).toEqual([]);
    expect(rows([entry], 'overdue')[0].renewals[0].days_remaining).toBe(-1);
    expect(centerRows(accounts, [entry], [], [], 'renewals', new Date('2026-07-01T04:00:00Z'), 'America/Phoenix')).toHaveLength(1);
  });
  it('keeps renewals with an unknown effective date visible without counting them as verified active', () => {
    const [result] = rows([policy({ effective_date: null })]);
    expect(result.renewals).toHaveLength(1);
    expect(result.active_policies).toBe(0);
    expect(result.active_policies_unknown).toBe(1);
    expect(result.renewals[0].premium_risk).toBe('unknown');
  });
  it('compares only a unique linked term with matching duration and flags 10 percent', () => {
    expect(compareRenewal(policy(), [next()])).toMatchObject({ current: 1000, renewal: 1100, change: 100, percent: 10 });
    expect(rows([policy(), next()])[0].renewals[0].premium_risk).toBe('high');
    expect(compareRenewal(policy(), [next(), next({ id: 'other' })])).toBeNull();
    expect(compareRenewal(policy(), [next({ expiration_date: '2026-12-01' })])).toBeNull();
    expect(compareRenewal(policy(), [next({ client_id: 'other' })])).toBeNull();
    expect(compareRenewal(policy({ premium: 0 }), [next()])?.percent).toBeNull();
  });
  it('does not present missing premium data as low risk or mark every overdue record lost', () => {
    const [item] = rows([policy()]);
    expect(item.renewals[0].premium_risk).toBe('unknown');
    expect(item.renewals[0].signals).toContain('Renewal premium not recorded or not comparable');
    expect(rows([policy({ status: 'lapsed', renewal_date: '2026-06-30' })], 'overdue')).toHaveLength(1);
  });
  it('uses configured percentage or dollar increases without treating an unknown percentage as low risk', () => {
    const config = { premium_percent: 20, premium_dollars: 100, revision: 1 };
    const result = centerRows(accounts, [policy(), next()], [], [], 'renewals', now, 'America/Phoenix', config);
    expect(result[0].renewals[0]).toMatchObject({ premium_risk: 'high', risk_reasons: ['Premium increase meets the $100.00 threshold'] });
    const below = centerRows(accounts, [policy(), next({ premium: 1099 })], [], [], 'renewals', now, 'America/Phoenix', config);
    expect(below[0].renewals[0].premium_risk).toBe('not_high');
    const zero = centerRows(accounts, [policy({ premium: 0 }), next({ premium: 99 })], [], [], 'renewals', now, 'America/Phoenix', config);
    expect(zero[0].renewals[0].premium_risk).toBe('unknown');
  });
  it('distinguishes a recorded offer from an issued term and refuses mismatched offer dates', () => {
    const offer: RenewalOffer = { id: 'offer', account_id: 'a', policy_id: 'p', renewal_term: '2026-07-01',
      carrier: 'Carrier', premium: 1100, effective_date: '2026-07-01', expiration_date: '2027-07-01',
      limits: '', deductibles: '', source_reference: 'Carrier proposal', revision: 1, updated_at: '2026-06-01T00:00:00Z' };
    const calculate = (policies: CenterPolicy[], item: RenewalOffer) =>
      centerRows(accounts, policies, [], [], 'renewals', now, 'America/Phoenix', DEFAULT_RETENTION_RISK, [item])[0].renewals[0];
    expect(calculate([policy()], offer).comparison).toMatchObject({ source: 'offer', next_policy_id: null, percent: 10 });
    expect(calculate([policy(), next()], offer).comparison).toMatchObject({ source: 'issued', next_policy_id: 'next' });
    expect(calculate([policy()], { ...offer, expiration_date: '2026-12-01' }).comparison).toBeNull();
    expect(calculate([policy()], { ...offer, account_id: 'other' }).comparison).toBeNull();
  });
  it('does not present a partial set of comparisons as a complete account total', () => {
    const [row] = rows([policy(), next(), policy({ id: 'p2', premium: 500 })]);
    expect(summarizePremiums(row.renewals)).toEqual({ current: 1500, renewal: null, change: null, partial: true });
  });
});
