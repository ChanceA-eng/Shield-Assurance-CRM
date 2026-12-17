import { arizonaDateTimeInput } from './arizona-time';
import { accountLifecycle, isInForcePolicy } from './account-lifecycle';
import { createHash } from 'node:crypto';

export interface RetentionAccount {
  id: string;
  full_name: string;
  account_type?: string | null;
  agent_user_id?: string | null;
}

export interface RetentionAsset {
  id?: string;
  updated_at?: string | null;
  client_id: string | null;
  asset_type: string;
}

export interface RetentionPolicy {
  id: string;
  client_id: string | null;
  account_id?: string | null;
  line_of_business: string | null;
  status: string | null;
  effective_date: string | null;
  expiration_date: string | null;
  renewal_date: string | null;
}
export interface RetentionExposure {
  client_id: string;
  kind: 'cyber' | 'professional_liability';
  evidence_key: string;
}

export interface RetentionSuggestion {
  type: 'home_auto' | 'auto_home' | 'personal_umbrella' | 'bop_workers_comp'
    | 'commercial_property' | 'commercial_liability' | 'commercial_auto' | 'inland_marine' | 'commercial_umbrella'
    | 'cyber' | 'professional_liability' | 'single_policy_review';
  title: string;
  evidence: string;
  question: string;
  evidence_key: string;
  decision: RetentionDecision | null;
  decision_revision: number | null;
}
export const RETENTION_SUGGESTION_TYPES: ReadonlyArray<RetentionSuggestion['type']> = [
  'home_auto', 'auto_home', 'personal_umbrella', 'bop_workers_comp', 'commercial_property',
  'commercial_liability', 'commercial_auto', 'inland_marine', 'commercial_umbrella', 'cyber', 'professional_liability',
  'single_policy_review',
];

export interface RetentionDecision {
  account_id: string;
  suggestion_type: RetentionSuggestion['type'];
  evidence_key: string;
  disposition: 'reviewed' | 'qualified' | 'outside_coverage' | 'not_suitable' | 'follow_up';
  notes: string;
  assigned_to: string;
  revision: number;
}

export interface RetentionOpportunity {
  account_id: string;
  account_name: string;
  assigned_to: string | null;
  recorded_policy_count: number;
  suggestions: RetentionSuggestion[];
}

type Line = 'home' | 'personal_auto' | 'personal_umbrella' | 'bop' | 'workers_comp' | 'property'
  | 'liability' | 'commercial_auto' | 'inland_marine' | 'commercial_umbrella' | 'cyber' | 'professional_liability';

const relevantLines: Record<RetentionSuggestion['type'], Line[]> = {
  home_auto: ['home', 'personal_auto'], auto_home: ['home', 'personal_auto'],
  personal_umbrella: ['home', 'personal_auto', 'personal_umbrella'],
  bop_workers_comp: ['bop', 'liability', 'property', 'commercial_auto', 'workers_comp'],
  commercial_property: ['liability', 'bop', 'property'], commercial_liability: ['liability', 'bop', 'property'],
  commercial_auto: ['bop', 'liability', 'property', 'commercial_auto'],
  inland_marine: ['bop', 'liability', 'property', 'commercial_auto', 'inland_marine'],
  commercial_umbrella: ['bop', 'liability', 'commercial_auto', 'commercial_umbrella'],
  cyber: ['cyber', 'bop', 'liability', 'property', 'commercial_auto'],
  professional_liability: ['professional_liability', 'bop', 'liability', 'property', 'commercial_auto'],
  single_policy_review: [],
};

function evidenceKey(type: RetentionSuggestion['type'], account: RetentionAccount, policies: RetentionPolicy[], assets: RetentionAsset[], exposures: RetentionExposure[]): string {
  const relevant = policies.filter((policy) => {
    const line = lineKind(policy.line_of_business, account.account_type);
    return type === 'single_policy_review' || (line !== null && relevantLines[type].includes(line));
  }).map((policy) => [policy.id, policy.line_of_business, policy.status, policy.effective_date, policy.expiration_date, policy.renewal_date])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const assetType = type === 'commercial_auto' ? 'vehicle' : type === 'inland_marine' ? 'equipment' : null;
  const exposure = assets.filter((asset) => type === 'single_policy_review' || asset.asset_type === assetType)
    .map((asset) => [asset.id ?? '', asset.asset_type, asset.updated_at ?? ''])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const research = exposures.filter((item) => item.kind === type).map((item) => item.evidence_key).sort();
  return createHash('sha256').update(JSON.stringify([type, account.account_type ?? null, relevant, exposure, research])).digest('hex');
}

export function applyRetentionDecisions(opportunities: RetentionOpportunity[], decisions: RetentionDecision[]): RetentionOpportunity[] {
  const indexed = new Map(decisions.map((decision) => [`${decision.account_id}:${decision.suggestion_type}`, decision]));
  return opportunities.map((opportunity) => ({ ...opportunity, suggestions: opportunity.suggestions.map((suggestion) => {
    const decision = indexed.get(`${opportunity.account_id}:${suggestion.type}`);
    return { ...suggestion, decision: decision?.evidence_key === suggestion.evidence_key ? decision : null,
      decision_revision: decision?.revision ?? null };
  }) }));
}

export function openRetentionSuggestions(suggestions: RetentionSuggestion[]): RetentionSuggestion[] {
  return suggestions.filter((suggestion) => !suggestion.decision
    || suggestion.decision.disposition === 'qualified' || suggestion.decision.disposition === 'follow_up');
}

function lineKind(value: string | null, accountType?: string | null): Line | null {
  const line = (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (/^(home|homeowners?|home owners?|renters?|condo|condominium)( insurance| policy)?$/.test(line)) return 'home';
  if (/^auto( insurance| policy)?$/.test(line)) {
    if (accountType === 'commercial') return 'commercial_auto';
    if (accountType !== 'personal') return null;
  }
  if (/^(auto|personal auto|personal automobile|private passenger auto)( insurance| policy)?$/.test(line)) return 'personal_auto';
  if (/^(personal umbrella|personal excess)( insurance| policy)?$/.test(line)) return 'personal_umbrella';
  if (/^(bop|business owners?( policy)?|businessowners?( policy)?)( insurance)?$/.test(line)) return 'bop';
  if (/^(wc|workers? comp|workers? compensation)( insurance| policy)?$/.test(line)) return 'workers_comp';
  if (/^(commercial property|business property)( insurance| policy)?$/.test(line)) return 'property';
  if (/^(general liability|commercial general liability|cgl)( insurance| policy)?$/.test(line)) return 'liability';
  if (/^(commercial auto|commercial automobile|business auto)( insurance| policy)?$/.test(line)) return 'commercial_auto';
  if (/^(inland marine|tools and equipment)( insurance| policy)?$/.test(line)) return 'inland_marine';
  if (/^(commercial umbrella|commercial excess)( insurance| policy)?$/.test(line)) return 'commercial_umbrella';
  if (/^(cyber|cyber liability|cyber insurance)( insurance| policy)?$/.test(line)) return 'cyber';
  if (/^(professional liability|errors and omissions|e o|e&o)( insurance| policy)?$/.test(line)) return 'professional_liability';
  return null;
}

export function retentionOpportunities(accounts: RetentionAccount[], policies: RetentionPolicy[], now = new Date(), assets: RetentionAsset[] = [],
  exposures: RetentionExposure[] = []): RetentionOpportunity[] {
  const today = arizonaDateTimeInput(now).slice(0, 10);
  const byAccount = new Map<string, RetentionPolicy[]>();
  const recordedByAccount = new Map<string, RetentionPolicy[]>();
  const assetsByAccount = new Map<string, RetentionAsset[]>();
  const exposuresByAccount = new Map<string, RetentionExposure[]>();
  for (const policy of policies) {
    if (!policy.client_id) continue;
    const recorded = recordedByAccount.get(policy.client_id) ?? [];
    recorded.push(policy);
    recordedByAccount.set(policy.client_id, recorded);
    if (!isInForcePolicy(policy)) continue;
    const entries = byAccount.get(policy.client_id) ?? [];
    entries.push(policy);
    byAccount.set(policy.client_id, entries);
  }
  for (const asset of assets) {
    if (!asset.client_id) continue;
    const entries = assetsByAccount.get(asset.client_id) ?? [];
    entries.push(asset);
    assetsByAccount.set(asset.client_id, entries);
  }
  for (const exposure of exposures) {
    const entries = exposuresByAccount.get(exposure.client_id) ?? [];
    entries.push(exposure);
    exposuresByAccount.set(exposure.client_id, entries);
  }
  const results: RetentionOpportunity[] = [];
  for (const account of accounts) {
    const entries = byAccount.get(account.id) ?? [];
    const current = (kind: Line): boolean =>
      accountLifecycle(entries.filter((policy) => lineKind(policy.line_of_business, account.account_type) === kind), now) === 'Active client';
    // Unknown or future dates are not evidence that a recorded policy is absent.
    const possiblyHeld = (kind: Line): boolean => entries.some((policy) => {
      const end = policy.expiration_date ?? policy.renewal_date;
      const ambiguousAuto = (kind === 'personal_auto' || kind === 'commercial_auto')
        && /^auto( insurance| policy)?$/.test((policy.line_of_business ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
        && account.account_type !== 'personal' && account.account_type !== 'commercial';
      return (lineKind(policy.line_of_business, account.account_type) === kind || ambiguousAuto) && (!end || end >= today);
    });
    const suggestions: Array<Omit<RetentionSuggestion, 'evidence_key' | 'decision' | 'decision_revision'>> = [];
    if (current('home') && !possiblyHeld('personal_auto')) suggestions.push({
      type: 'home_auto', title: 'Review auto bundling', evidence: 'A current home, renters or condo policy is recorded; no current personal auto policy is recorded in the CRM.',
      question: 'Ask whether they have auto coverage elsewhere and would like a bundle review.',
    });
    if ((current('bop') || current('liability') || current('property') || current('commercial_auto')) && !possiblyHeld('workers_comp')) suggestions.push({
      type: 'bop_workers_comp', title: 'Review workers’ compensation', evidence: 'A current business policy is recorded; no current workers’ compensation policy is recorded in the CRM.',
      question: 'Ask about employees and existing workers’ compensation coverage.',
    });
    if (current('personal_auto') && !possiblyHeld('home')) suggestions.push({
      type: 'auto_home', title: 'Review home, renters or condo coverage',
      evidence: 'A current personal auto policy is recorded; no home, renters or condo policy is recorded in the CRM.',
      question: 'Ask whether they own or rent their home, have other vehicles or a business, and what coverage they carry elsewhere.',
    });
    if ((current('home') || current('personal_auto')) && !possiblyHeld('personal_umbrella')) suggestions.push({
      type: 'personal_umbrella', title: 'Review personal umbrella coverage',
      evidence: 'Personal coverage is recorded; no personal umbrella policy is recorded in the CRM.',
      question: 'Review existing coverage and the client’s needs.',
    });
    if (current('liability') && !possiblyHeld('bop') && !possiblyHeld('property')) suggestions.push({
      type: 'commercial_property', title: 'Review business property coverage',
      evidence: 'General liability is recorded; no business property or BOP policy is recorded in the CRM.',
      question: 'Review existing coverage and the business’s exposures.',
    });
    if (current('property') && !possiblyHeld('bop') && !possiblyHeld('liability')) suggestions.push({
      type: 'commercial_liability', title: 'Review business liability coverage',
      evidence: 'Commercial property is recorded; no general liability or BOP policy is recorded in the CRM.',
      question: 'Review existing coverage and the business’s exposures.',
    });
    const commercial = (account.account_type === 'commercial' && accountLifecycle(entries, now) === 'Active client')
      || current('bop') || current('liability') || current('property') || current('commercial_auto');
    const accountAssets = assetsByAccount.get(account.id) ?? [];
    const accountExposures = exposuresByAccount.get(account.id) ?? [];
    if (commercial && accountAssets.some((asset) => asset.asset_type === 'vehicle') && !possiblyHeld('commercial_auto')) suggestions.push({
      type: 'commercial_auto', title: 'Review commercial auto coverage',
      evidence: 'A vehicle is recorded on this business account; no commercial auto policy is recorded in the CRM.',
      question: 'Review vehicle use and existing coverage.',
    });
    if (commercial && accountAssets.some((asset) => asset.asset_type === 'equipment') && !possiblyHeld('inland_marine')) suggestions.push({
      type: 'inland_marine', title: 'Review tools and equipment coverage',
      evidence: 'Equipment is recorded on this business account; no inland marine policy is recorded in the CRM.',
      question: 'Review equipment and existing coverage.',
    });
    if ((current('bop') || current('liability') || current('commercial_auto')) && !possiblyHeld('commercial_umbrella')) suggestions.push({
      type: 'commercial_umbrella', title: 'Review commercial umbrella coverage',
      evidence: 'Business liability or auto coverage is recorded; no commercial umbrella policy is recorded in the CRM.',
      question: 'Review limits and existing coverage.',
    });
    if (commercial && accountExposures.some((item) => item.kind === 'cyber') && !possiblyHeld('cyber')) suggestions.push({
      type: 'cyber', title: 'Review cyber coverage',
      evidence: 'A recent linked business source reports a website; no cyber policy is recorded in the CRM.',
      question: 'Review the client’s digital exposures and existing coverage.',
    });
    if (commercial && accountExposures.some((item) => item.kind === 'professional_liability') && !possiblyHeld('professional_liability')) suggestions.push({
      type: 'professional_liability', title: 'Review professional liability coverage',
      evidence: 'A recent linked business source reports professional services; no professional liability policy is recorded in the CRM.',
      question: 'Review the client’s professional services and existing coverage.',
    });
    const recorded = recordedByAccount.get(account.id) ?? [];
    const potentiallyCurrent = recorded.filter((policy) => {
      const end = policy.expiration_date ?? policy.renewal_date;
      return isInForcePolicy(policy) && (!policy.effective_date || policy.effective_date <= today) && (!end || end >= today);
    });
    if ((recorded.length === 1 || potentiallyCurrent.length === 1) && suggestions.length === 0) {
      const reviewPolicy = recorded.length === 1 ? recorded[0] : potentiallyCurrent[0];
      const line = reviewPolicy.line_of_business?.trim();
      suggestions.push({
        type: 'single_policy_review',
        title: 'Review additional coverage',
        evidence: `${recorded.length === 1 ? 'One policy is recorded in the CRM' : 'One potentially current policy is recorded'}`
          + `${line ? ` (${line})` : ''}. Recorded status: ${reviewPolicy.status?.trim() || 'unknown'}; term: `
          + `${reviewPolicy.effective_date || 'unknown'} to ${reviewPolicy.expiration_date || reviewPolicy.renewal_date || 'unknown'}. `
          + 'Verify current coverage and any coverage held elsewhere.',
        question: 'Ask about other vehicles, home ownership or renting, business activities and existing insurance.',
      });
    }
    if (suggestions.length) results.push({ account_id: account.id, account_name: account.full_name, assigned_to: account.agent_user_id ?? null,
      recorded_policy_count: recorded.length,
      suggestions: suggestions.map((suggestion) => ({ ...suggestion,
        evidence_key: evidenceKey(suggestion.type, account, suggestion.type === 'single_policy_review' ? recorded : entries,
          accountAssets, accountExposures), decision: null, decision_revision: null })) });
  }
  return results.sort((a, b) => a.account_name.localeCompare(b.account_name) || a.account_id.localeCompare(b.account_id));
}
