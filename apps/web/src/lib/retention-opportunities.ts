import { arizonaDateTimeInput } from './arizona-time';
import { accountLifecycle, isInForcePolicy } from './account-lifecycle';
import { createHash } from 'node:crypto';
import { compareOpportunityPriority, opportunityPriority, opportunityReviewPriority, type OpportunityPriority } from './opportunity-priority';
import type { SharedOpportunity } from './shared-opportunity-book';
import { opportunityAssetExamples, opportunityProfile } from './opportunity-profile';

export interface RetentionAccount {
  id: string;
  full_name: string;
  account_type?: string | null;
  agent_user_id?: string | null;
  csr_user_id?: string | null;
  intake_details?: unknown;
}

export interface RetentionAsset {
  id?: string;
  updated_at?: string | null;
  client_id: string | null;
  asset_type: string;
  details?: unknown;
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
  source?: string;
  source_as_of?: string;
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
  shared?: SharedOpportunity;
  sharedReviews?: SharedOpportunity[];
  sharedConflict?: boolean;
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
  recorded_assets: { vehicles: number; properties: number; equipment: number; drivers: number };
  priority: OpportunityPriority;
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
  const assetType = type === 'commercial_auto' || type === 'home_auto' ? 'vehicle'
    : type === 'inland_marine' ? 'equipment' : type === 'auto_home' || type === 'commercial_property' ? 'property' : null;
  const exposure = assets.filter((asset) => type === 'single_policy_review' || asset.asset_type === assetType
    || ((type === 'personal_umbrella' || type === 'commercial_umbrella') && ['vehicle', 'property'].includes(asset.asset_type)))
    .map((asset) => [asset.id ?? '', asset.asset_type, asset.updated_at ?? ''])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const research = exposures.filter((item) => item.kind === type).map((item) => item.evidence_key).sort();
  const profile = type === 'bop_workers_comp' ? opportunityProfile(account.intake_details) : null;
  const key: unknown[] = [type, account.account_type ?? null, relevant, exposure, research];
  if (profile?.hasEmployees) key.push(profile);
  return createHash('sha256').update(JSON.stringify(key)).digest('hex');
}

export function applyRetentionDecisions(opportunities: RetentionOpportunity[], decisions: RetentionDecision[],
  shared: SharedOpportunity[] = []): RetentionOpportunity[] {
  const indexed = new Map(decisions.map((decision) => [`${decision.account_id}:${decision.suggestion_type}`, decision]));
  return opportunities.map((opportunity) => ({ ...opportunity, suggestions: opportunity.suggestions.map((suggestion) => {
    const decision = indexed.get(`${opportunity.account_id}:${suggestion.type}`);
    const links = shared.filter((item) => item.match.accountId === opportunity.account_id && item.match.accountType === suggestion.type);
    const link = links.length === 1 ? links[0] : undefined;
    const local = decision?.evidence_key === suggestion.evidence_key ? decision : null;
    const hasShared = links.some((item) => item.supersedesLocal || item.conflict);
    const first = links[0]?.decision;
    const agrees = !!first && links.every((item) => item.decision
      && item.decision.disposition === first.disposition && item.decision.notes === first.notes);
    const conflict = links.some((item) => item.conflict)
      || (links.filter((item) => item.decision).length > 1 && !agrees);
    const effective = hasShared ? agrees && !conflict && first
      ? { account_id: opportunity.account_id, suggestion_type: suggestion.type, evidence_key: suggestion.evidence_key,
        disposition: first.disposition, notes: first.notes, assigned_to: local?.assigned_to ?? first.updated_by, revision: first.revision }
      : null : local;
    return { ...suggestion, decision: effective, decision_revision: decision?.revision ?? null,
      ...(link ? { shared: link } : links.length > 1 ? { sharedReviews: links } : {}),
      ...(conflict || hasShared && !agrees ? { sharedConflict: true } : {}) };
  }) }));
}

export function openRetentionSuggestions(suggestions: RetentionSuggestion[]): RetentionSuggestion[] {
  const open = suggestions.filter((suggestion) => !suggestion.decision
    || suggestion.decision.disposition === 'qualified' || suggestion.decision.disposition === 'follow_up');
  return open.some((suggestion) => suggestion.type !== 'single_policy_review')
    ? open.filter((suggestion) => suggestion.type !== 'single_policy_review') : open;
}

export function reprioritizeRetentionOpportunity(opportunity: RetentionOpportunity): RetentionOpportunity {
  if (opportunity.priority.category === 'renewal_due') return opportunity;
  const { vehicles, properties, equipment, drivers } = opportunity.recorded_assets;
  const hasAssets = opportunity.suggestions.some(({ type }) =>
    type === 'single_policy_review' && vehicles + properties + equipment + drivers > 0
    || (type === 'home_auto' || type === 'commercial_auto') && vehicles > 0
    || type === 'auto_home' && properties > 0
    || type === 'inland_marine' && equipment > 0
    || (type === 'personal_umbrella' || type === 'commercial_umbrella') && vehicles + properties >= 2
    || type === 'commercial_property' && properties > 0);
  const hasResearch = opportunity.suggestions.some(({ type }) => type === 'cyber' || type === 'professional_liability');
  return { ...opportunity, priority: opportunityReviewPriority(hasAssets, hasResearch,
    opportunity.suggestions.some(({ type }) => type !== 'single_policy_review')) };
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

function assetExamples(assets: RetentionAsset[], kind: 'vehicle' | 'property' | 'equipment'): string {
  const examples = opportunityAssetExamples(assets, kind);
  return examples.length ? ` Recorded: ${examples.join('; ')}.` : '';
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
    const accountAssets = assetsByAccount.get(account.id) ?? [];
    const assetCount = (kind: string): number => accountAssets.filter((asset) => asset.asset_type === kind).length;
    const vehicles = assetCount('vehicle'), properties = assetCount('property');
    const equipment = assetCount('equipment'), drivers = assetCount('driver');
    const profile = opportunityProfile(account.intake_details);
    if (account.account_type !== 'commercial' && current('home') && vehicles > 0 && !possiblyHeld('personal_auto')) suggestions.push({
      type: 'home_auto', title: 'Review auto bundling', evidence: `A current home, renters or condo policy is recorded; no current personal auto policy is recorded in the CRM.${vehicles ? ` ${vehicles} ${vehicles === 1 ? 'vehicle is' : 'vehicles are'} recorded.` : ''}${assetExamples(accountAssets, 'vehicle')}`,
      question: 'Ask whether they have auto coverage elsewhere and would like a bundle review.',
    });
    if ((current('bop') || current('liability') || current('property') || current('commercial_auto')) && profile.hasEmployees && !possiblyHeld('workers_comp')) suggestions.push({
      type: 'bop_workers_comp', title: 'Review workers’ compensation',
      evidence: `${profile.employees} employees are recorded${profile.industry ? ` for ${profile.industry}` : ''}; no current workers’ compensation policy is recorded in the CRM.`,
      question: 'Confirm employee roles, payroll and existing workers’ compensation coverage.',
    });
    if (account.account_type !== 'commercial' && current('personal_auto') && properties > 0 && !possiblyHeld('home')) suggestions.push({
      type: 'auto_home', title: 'Review home, renters or condo coverage',
      evidence: `A current personal auto policy is recorded; no home, renters or condo policy is recorded in the CRM.${properties ? ` ${properties} ${properties === 1 ? 'property is' : 'properties are'} recorded; verify its use.` : ''}${assetExamples(accountAssets, 'property')}`,
      question: 'Ask whether they own or rent their home, have other vehicles or a business, and what coverage they carry elsewhere.',
    });
    if (account.account_type !== 'commercial' && (current('home') || current('personal_auto')) && vehicles + properties >= 2 && !possiblyHeld('personal_umbrella')) suggestions.push({
      type: 'personal_umbrella', title: 'Review personal umbrella coverage',
      evidence: `${vehicles} vehicles and ${properties} properties are recorded; no personal umbrella policy is recorded in the CRM.`,
      question: 'Review existing coverage and the client’s needs.',
    });
    if (current('liability') && properties > 0 && !possiblyHeld('bop') && !possiblyHeld('property')) suggestions.push({
      type: 'commercial_property', title: 'Review business property coverage',
      evidence: `${properties} ${properties === 1 ? 'property is' : 'properties are'} recorded; no business property or BOP policy is recorded in the CRM.`,
      question: 'Review existing coverage and the business’s exposures.',
    });
    if (current('property') && !possiblyHeld('bop') && !possiblyHeld('liability')) suggestions.push({
      type: 'commercial_liability', title: 'Review business liability coverage',
      evidence: 'Commercial property is recorded; no general liability or BOP policy is recorded in the CRM.',
      question: 'Review existing coverage and the business’s exposures.',
    });
    const commercial = (account.account_type === 'commercial' && accountLifecycle(entries, now) === 'Active client')
      || current('bop') || current('liability') || current('property') || current('commercial_auto');
    const accountExposures = exposuresByAccount.get(account.id) ?? [];
    const sourceDetails = (kind: RetentionExposure['kind']): string => {
      const sources = [...new Set(accountExposures.filter((item) => item.kind === kind && item.source && item.source_as_of)
        .map((item) => `${item.source} (${item.source_as_of})`))].sort();
      return sources.length ? ` Source: ${sources.join(', ')}.` : '';
    };
    if (commercial && account.account_type !== 'personal' && accountAssets.some((asset) => asset.asset_type === 'vehicle') && !possiblyHeld('commercial_auto')) suggestions.push({
      type: 'commercial_auto', title: 'Review commercial auto coverage',
      evidence: `A vehicle is recorded on this business account; no commercial auto policy is recorded in the CRM.${assetExamples(accountAssets, 'vehicle')}`,
      question: 'Review vehicle use and existing coverage.',
    });
    if (commercial && accountAssets.some((asset) => asset.asset_type === 'equipment') && !possiblyHeld('inland_marine')) suggestions.push({
      type: 'inland_marine', title: 'Review tools and equipment coverage',
      evidence: `Equipment is recorded on this business account; no inland marine policy is recorded in the CRM.${assetExamples(accountAssets, 'equipment')}`,
      question: 'Review equipment and existing coverage.',
    });
    if ((current('bop') || current('liability') || current('commercial_auto')) && vehicles + properties >= 2 && !possiblyHeld('commercial_umbrella')) suggestions.push({
      type: 'commercial_umbrella', title: 'Review commercial umbrella coverage',
      evidence: `${vehicles} vehicles and ${properties} properties are recorded; no commercial umbrella policy is recorded in the CRM.`,
      question: 'Review limits and existing coverage.',
    });
    if (commercial && accountExposures.some((item) => item.kind === 'cyber') && !possiblyHeld('cyber')) suggestions.push({
      type: 'cyber', title: 'Review cyber coverage',
      evidence: `A recent linked business source reports a website; no cyber policy is recorded in the CRM.${sourceDetails('cyber')}`,
      question: 'Review the client’s digital exposures and existing coverage.',
    });
    if (commercial && accountExposures.some((item) => item.kind === 'professional_liability') && !possiblyHeld('professional_liability')) suggestions.push({
      type: 'professional_liability', title: 'Review professional liability coverage',
      evidence: `A recent linked business source reports professional services; no professional liability policy is recorded in the CRM.${sourceDetails('professional_liability')}`,
      question: 'Review the client’s professional services and existing coverage.',
    });
    const recorded = recordedByAccount.get(account.id) ?? [];
    const potentiallyCurrent = recorded.filter((policy) => {
      const end = policy.expiration_date ?? policy.renewal_date;
      return isInForcePolicy(policy) && (!policy.effective_date || policy.effective_date <= today) && (!end || end >= today);
    });
    if (recorded.length === 1 || potentiallyCurrent.length === 1) {
      const reviewPolicy = recorded.length === 1 ? recorded[0] : potentiallyCurrent[0];
      const line = reviewPolicy.line_of_business?.trim();
      suggestions.push({
        type: 'single_policy_review',
        title: 'Review additional coverage',
        evidence: `${recorded.length === 1 ? 'One policy is recorded in the CRM' : 'One potentially current policy is recorded'}`
          + `${line ? ` (${line})` : ''}. Recorded status: ${reviewPolicy.status?.trim() || 'unknown'}; term: `
          + `${reviewPolicy.effective_date || 'unknown'} to ${reviewPolicy.expiration_date || reviewPolicy.renewal_date || 'unknown'}. `
          + `${vehicles || properties || equipment || drivers ? ` Recorded assets: ${[
            vehicles ? `${vehicles} ${vehicles === 1 ? 'vehicle' : 'vehicles'}` : null,
            properties ? `${properties} ${properties === 1 ? 'property' : 'properties'}` : null,
            equipment ? `${equipment} equipment ${equipment === 1 ? 'record' : 'records'}` : null,
            drivers ? `${drivers} ${drivers === 1 ? 'driver' : 'drivers'}` : null,
          ].filter(Boolean).join(', ')}.` : ''} Verify current coverage and any coverage held elsewhere.`,
        question: account.account_type === 'commercial'
          ? 'Ask about employees, business vehicles, equipment and existing coverage.'
          : account.account_type === 'personal'
            ? 'Ask about household vehicles, home ownership or renting and existing coverage.'
            : 'Ask about household and business exposures and existing coverage.',
      });
    }
    const renewalDates = entries.filter((entry) => entry.effective_date && entry.effective_date <= today
      && (entry.expiration_date ?? entry.renewal_date ?? '') >= today)
      .map((entry) => entry.renewal_date ?? entry.expiration_date ?? '').filter(Boolean);
    if (suggestions.length) {
      const opportunity: RetentionOpportunity = { account_id: account.id, account_name: account.full_name, assigned_to: account.agent_user_id ?? null,
      recorded_policy_count: recorded.length,
      recorded_assets: { vehicles, properties, equipment, drivers },
      priority: opportunityPriority(today, renewalDates, false, false),
      suggestions: suggestions.map((suggestion) => ({ ...suggestion,
        evidence_key: evidenceKey(suggestion.type, account, suggestion.type === 'single_policy_review' ? recorded : entries,
          accountAssets, accountExposures), decision: null, decision_revision: null })) };
      results.push({ ...opportunity, priority: reprioritizeRetentionOpportunity({
        ...opportunity, suggestions: openRetentionSuggestions(opportunity.suggestions),
      }).priority });
    }
  }
  return results.sort((a, b) => compareOpportunityPriority(a.priority, b.priority)
    || a.account_name.localeCompare(b.account_name) || a.account_id.localeCompare(b.account_id));
}
