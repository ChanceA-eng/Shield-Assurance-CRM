import { addAgencyDays, agencyDateTimeInput } from './agency-time';
import { isInForcePolicy } from './account-lifecycle';
import type { RetentionOpportunity } from './retention-opportunities';

export interface CenterAccount {
  id: string;
  full_name: string;
  account_type?: string | null;
  agent_user_id?: string | null;
}

export interface CenterPolicy {
  id: string;
  client_id: string | null;
  account_id?: string | null;
  insured_name: string;
  policy_number: string | null;
  carrier: string;
  line_of_business: string;
  premium: number | string | null;
  status: string | null;
  effective_date: string | null;
  expiration_date: string | null;
  renewal_date: string | null;
  prior_policy_id: string | null;
}

export interface CenterReview {
  id: string;
  policy_id: string;
  renewal_term: string;
  status: string;
  assigned_to: string | null;
  notes: string | null;
  follow_up_date: string | null;
  next_policy_id: string | null;
  version: number;
}

export interface PremiumComparison {
  current: number;
  renewal: number;
  change: number;
  percent: number | null;
  next_policy_id: string | null;
  source: 'issued' | 'offer';
  next_effective_date: string;
  next_expiration_date: string;
}

export interface RenewalOffer {
  id: string;
  account_id: string;
  policy_id: string;
  renewal_term: string;
  carrier: string;
  premium: number;
  effective_date: string;
  expiration_date: string;
  limits: string;
  deductibles: string;
  source_reference: string;
  revision: number;
  updated_at: string;
}

export interface RetentionRiskSettings {
  premium_percent: number;
  premium_dollars: number | null;
  revision: number;
}

export const DEFAULT_RETENTION_RISK: RetentionRiskSettings = { premium_percent: 10, premium_dollars: null, revision: 1 };

export interface CenterRenewal {
  policy: CenterPolicy;
  renewal_on: string;
  days_remaining: number;
  review: CenterReview | null;
  comparison: PremiumComparison | null;
  offer: RenewalOffer | null;
  next_policies: Array<{ id: string; policy_number: string | null; carrier: string }>;
  premium_risk: 'high' | 'not_high' | 'unknown';
  risk_reasons: string[];
  signals: string[];
}

export interface CenterRow {
  account_id: string;
  account_name: string;
  assigned_to: string | null;
  active_policies: number;
  active_policies_unknown: number;
  renewal_on: string;
  renewals: CenterRenewal[];
  suggestions: RetentionOpportunity['suggestions'];
}

export interface RetentionSummary {
  renewing_policies: number;
  renewing_clients: number;
  high_premium_clients: number | null;
  sales_clients_without_renewal: number | null;
  overdue_policies: number | null;
}

export function retentionSummary(renewals: CenterRow[], overdue: CenterRow[], opportunities: RetentionOpportunity[],
  decisionsAvailable: boolean, reviewsAvailable: boolean, exposuresAvailable: boolean, offersAvailable: boolean): RetentionSummary {
  const renewingAccounts = new Set(renewals.map((row) => row.account_id));
  return {
    renewing_policies: renewals.reduce((count, row) => count + row.renewals.length, 0),
    renewing_clients: renewals.length,
    high_premium_clients: offersAvailable ? renewals.filter((row) => row.renewals.some((entry) => entry.premium_risk === 'high')).length : null,
    sales_clients_without_renewal: decisionsAvailable && exposuresAvailable
      ? opportunities.filter((row) => row.suggestions.length > 0 && !renewingAccounts.has(row.account_id)).length : null,
    overdue_policies: reviewsAvailable ? overdue.reduce((count, row) => count + row.renewals.length, 0) : null,
  };
}

function amount(value: number | string | null): number | null {
  if (value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error('Invalid policy premium.');
  return parsed;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86400000;
}

function compareTerms(policy: CenterPolicy, premium: number | string | null, effective: string | null,
  expiration: string | null, source: 'issued' | 'offer', nextPolicyId: string | null): PremiumComparison | null {
  const currentEnd = policy.expiration_date ?? policy.renewal_date;
  if (!policy.effective_date || !currentEnd || !effective || !expiration) return null;
  const currentLength = dayNumber(currentEnd) - dayNumber(policy.effective_date);
  const nextLength = dayNumber(expiration) - dayNumber(effective);
  const startGap = dayNumber(effective) - dayNumber(currentEnd);
  if (!Number.isFinite(currentLength) || !Number.isFinite(nextLength) || currentLength <= 0 || nextLength <= 0
    || Math.abs(currentLength - nextLength) > 1 || startGap < 0 || startGap > 1) return null;
  const current = amount(policy.premium), renewal = amount(premium);
  if (current === null || renewal === null) return null;
  const change = Math.round((renewal - current) * 100) / 100;
  return { current, renewal, change, percent: current === 0 ? null : Math.round(change / current * 10000) / 100,
    source, next_policy_id: nextPolicyId, next_effective_date: effective, next_expiration_date: expiration };
}

export function compareRenewal(policy: CenterPolicy, next: CenterPolicy[]): PremiumComparison | null {
  const candidates = next.filter((item) => item.prior_policy_id === policy.id && item.client_id === policy.client_id && isInForcePolicy(item));
  if (candidates.length !== 1) return null;
  const candidate = candidates[0];
  return compareTerms(policy, candidate.premium, candidate.effective_date, candidate.expiration_date ?? candidate.renewal_date, 'issued', candidate.id);
}

export function centerRows(
  accounts: CenterAccount[], policies: CenterPolicy[], reviews: CenterReview[], opportunities: RetentionOpportunity[],
  view: 'renewals' | 'overdue', now: Date, timeZone: string, settings: RetentionRiskSettings = DEFAULT_RETENTION_RISK,
  offers: RenewalOffer[] = [],
): CenterRow[] {
  const today = agencyDateTimeInput(now, timeZone).slice(0, 10);
  const end = addAgencyDays(today, 90, timeZone);
  const policiesByAccount = new Map<string, CenterPolicy[]>();
  const reviewsByTerm = new Map(reviews.map((review) => [`${review.policy_id}:${review.renewal_term}`, review]));
  const offersByTerm = new Map(offers.map((offer) => [`${offer.policy_id}:${offer.renewal_term}`, offer]));
  const suggestions = new Map(opportunities.map((item) => [item.account_id, item.suggestions]));
  for (const policy of policies) {
    if (!policy.client_id) continue;
    const entries = policiesByAccount.get(policy.client_id) ?? [];
    entries.push(policy);
    policiesByAccount.set(policy.client_id, entries);
  }
  const rows: CenterRow[] = [];
  for (const account of accounts) {
    const entries = policiesByAccount.get(account.id) ?? [];
    const activeCount = entries.filter((policy) => isInForcePolicy(policy) && policy.effective_date
      && policy.effective_date <= today && (policy.expiration_date ?? policy.renewal_date ?? '') >= today).length;
    const unknownCount = entries.filter((policy) => isInForcePolicy(policy)
      && (!policy.effective_date || !(policy.expiration_date ?? policy.renewal_date))).length;
    const renewals: CenterRenewal[] = [];
    for (const policy of entries) {
      const renewalOn = policy.renewal_date ?? policy.expiration_date;
      const isOverdueStatus = ['expired', 'lapsed'].includes((policy.status ?? '').toLowerCase());
      if ((!isInForcePolicy(policy) && !(view === 'overdue' && isOverdueStatus))
        || (policy.effective_date && policy.effective_date > today) || !renewalOn) continue;
      if (view === 'renewals' ? renewalOn < today || renewalOn > end : renewalOn >= today) continue;
      const review = reviewsByTerm.get(`${policy.id}:${renewalOn}`) ?? null;
      const successor = entries.filter((item) => item.prior_policy_id === policy.id && isInForcePolicy(item));
      if (view === 'overdue' && review?.status === 'renewed' && successor.some((item) => item.id === review.next_policy_id)) continue;
      const offer = offersByTerm.get(`${policy.id}:${renewalOn}`) ?? null;
      const comparison = compareRenewal(policy, entries) ?? (offer && offer.account_id === account.id
        ? compareTerms(policy, offer.premium, offer.effective_date, offer.expiration_date, 'offer', null) : null);
      const riskReasons: string[] = [];
      if (comparison && comparison.change > 0) {
        if (comparison.current > 0 && comparison.change / comparison.current * 100 >= settings.premium_percent) {
          riskReasons.push(`Premium increase meets the ${settings.premium_percent}% threshold`);
        }
        if (settings.premium_dollars !== null && comparison.change >= settings.premium_dollars) {
          riskReasons.push(`Premium increase meets the $${settings.premium_dollars.toFixed(2)} threshold`);
        }
      }
      const premiumRisk = riskReasons.length ? 'high' : comparison?.percent === null || !comparison ? 'unknown' : 'not_high';
      const signals = comparison ? [] : ['Renewal premium not recorded or not comparable'];
      if (review?.status === 'non_renewed') signals.push('Non-renewal recorded');
      if (review?.follow_up_date && review.follow_up_date < today && ['in_review', 'remarketing'].includes(review.status)) {
        signals.push('Renewal follow-up overdue');
      }
      renewals.push({ policy, renewal_on: renewalOn, days_remaining: dayNumber(renewalOn) - dayNumber(today),
        review, comparison, offer, next_policies: successor.map((item) => ({ id: item.id, policy_number: item.policy_number, carrier: item.carrier })),
        premium_risk: premiumRisk, risk_reasons: riskReasons, signals });
    }
    renewals.sort((a, b) => a.renewal_on.localeCompare(b.renewal_on) || a.policy.id.localeCompare(b.policy.id));
    if (renewals.length) rows.push({ account_id: account.id, account_name: account.full_name, assigned_to: account.agent_user_id ?? null,
      active_policies: activeCount, active_policies_unknown: unknownCount,
      renewal_on: renewals[0].renewal_on, renewals, suggestions: suggestions.get(account.id) ?? [] });
  }
  return rows.sort((a, b) => a.renewal_on.localeCompare(b.renewal_on) || a.account_name.localeCompare(b.account_name)
    || a.account_id.localeCompare(b.account_id));
}
