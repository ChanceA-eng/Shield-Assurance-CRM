import { COMMERCIAL_COVERAGES, PERSONAL_COVERAGES } from './agent-lead-intake';
import { arizonaDateTimeInput } from './arizona-time';
import { compareOpportunityPriority, opportunityPriority, type OpportunityPriority } from './opportunity-priority';
import { isRenewalCalendarDate } from './renewal-review';
import { isRecord } from './workspace-validation';
import { createHash } from 'node:crypto';
import type { SharedOpportunity } from './shared-opportunity-book';
import { opportunityAssetExamples, opportunityProfile } from './opportunity-profile';

export interface OpportunityLead {
  id: string;
  full_name: string;
  account_id: string | null;
  primary_coverage: string | null;
  line_of_business: string | null;
  source?: string | null;
  agent_user_id?: string | null;
  csr_user_id?: string | null;
  industry?: string | null;
  est_employees?: string | null;
  form_payload: unknown;
}

export interface LeadOpportunityAsset {
  id?: string;
  lead_id: string | null;
  client_id?: string | null;
  asset_type: string;
  source?: 'lead' | 'account';
  details?: unknown;
}
export type LeadSuggestionType = 'requested_coverage' | 'personal_auto' | 'commercial_auto' | 'property'
  | 'equipment' | 'workers_comp' | 'missing_coverage';
export type LeadDisposition = 'reviewed' | 'qualified' | 'outside_coverage' | 'not_suitable' | 'follow_up';
export interface LeadOpportunityDecision {
  lead_id: string;
  suggestion_type: LeadSuggestionType;
  evidence_key: string;
  disposition: LeadDisposition;
  notes: string;
  revision: number;
  invalidated_by_merge_at?: string | null;
}
export interface LeadSuggestion {
  type: LeadSuggestionType;
  title: string;
  evidence: string;
  next_step: string;
  evidence_key: string;
  has_recorded_exposure: boolean;
  decision: LeadOpportunityDecision | null;
  decision_revision: number | null;
  shared?: SharedOpportunity;
}

export interface LeadOpportunity {
  lead_id: string;
  lead_name: string;
  linked_account: boolean;
  accessible_account?: { id: string; name: string | null } | null;
  can_edit_decisions?: boolean;
  priority: OpportunityPriority;
  suggestions: LeadSuggestion[];
}

function leadPriority(today: string, renewalDates: string[], suggestions: LeadSuggestion[]): OpportunityPriority {
  const priority = opportunityPriority(today, renewalDates, suggestions.some((item) => item.has_recorded_exposure),
    suggestions.some((item) => item.type === 'requested_coverage'));
  return priority.category === 'recorded_exposure' ? { ...priority, reason: 'Recorded exposure to review' } : priority;
}

export function applyLeadDecisions(opportunities: LeadOpportunity[], decisions: LeadOpportunityDecision[], includeClosed: boolean,
  shared: SharedOpportunity[] = []): LeadOpportunity[] {
  const index = new Map(decisions.map((decision) => [`${decision.lead_id}:${decision.suggestion_type}`, decision]));
  return opportunities.map((opportunity) => {
    const suggestions = opportunity.suggestions.map((suggestion) => {
      const decision = index.get(`${opportunity.lead_id}:${suggestion.type}`);
      const link = shared.find((item) => item.match.leadId === opportunity.lead_id && item.match.leadType === suggestion.type);
      const local = decision?.evidence_key === suggestion.evidence_key && !decision.invalidated_by_merge_at ? decision : null;
      const effective = link?.conflict ? null : link?.supersedesLocal
        ? link.decision ? { lead_id: opportunity.lead_id, suggestion_type: suggestion.type, evidence_key: suggestion.evidence_key,
          disposition: link.decision.disposition, notes: link.decision.notes, revision: link.decision.revision } : null : local;
      return { ...suggestion, decision: effective, decision_revision: decision?.revision ?? null, ...(link ? { shared: link } : {}) };
    }).filter((suggestion) => includeClosed || !suggestion.decision
      || suggestion.decision.disposition === 'qualified' || suggestion.decision.disposition === 'follow_up');
    const priority = opportunity.priority.category === 'renewal_due' ? opportunity.priority
      : leadPriority('', [], suggestions);
    return { ...opportunity, priority, suggestions };
  }).filter((opportunity) => opportunity.suggestions.length > 0)
    .sort((a, b) => compareOpportunityPriority(a.priority, b.priority)
      || a.lead_name.localeCompare(b.lead_name) || a.lead_id.localeCompare(b.lead_id));
}

export function leadOpportunities(leads: OpportunityLead[], assets: LeadOpportunityAsset[], now = new Date()): LeadOpportunity[] {
  const today = arizonaDateTimeInput(now).slice(0, 10);
  const byLead = new Map<string, LeadOpportunityAsset[]>();
  for (const asset of assets) {
    if (!asset.lead_id) continue;
    const list = byLead.get(asset.lead_id) ?? [];
    list.push(asset);
    byLead.set(asset.lead_id, list);
  }
  const result: LeadOpportunity[] = [];
  for (const lead of leads) {
    const payload = isRecord(lead.form_payload) ? lead.form_payload : {};
    const intake = isRecord(payload.agent_intake) ? payload.agent_intake : null;
    const answers = intake && isRecord(intake.answers) ? intake.answers : null;
    const context = isRecord(payload.lead_context) ? payload.lead_context : {};
    const metadata = isRecord(payload.metadata) ? payload.metadata : {};
    const personalReview = isRecord(context.personalReview) ? context.personalReview
      : isRecord(metadata.personalReview) ? metadata.personalReview : {};
    const guide = isRecord(metadata.guide) ? metadata.guide : {};
    const kind = intake?.kind === 'personal' || intake?.kind === 'commercial' ? intake.kind : null;
    const capturedAt = intake && typeof intake.captured_at === 'string' ? Date.parse(intake.captured_at) : NaN;
    const capturedDay = Number.isFinite(capturedAt) ? arizonaDateTimeInput(new Date(capturedAt)).slice(0, 10) : '';
    const options = kind === 'personal' ? PERSONAL_COVERAGES : kind === 'commercial' ? COMMERCIAL_COVERAGES : [];
    const requested = answers && Array.isArray(answers.coverages)
      ? [...new Set(answers.coverages.filter((value): value is string => typeof value === 'string'))] : [];
    const coverageComplete = !!answers && Array.isArray(answers.coverages) && answers.coverages.length > 0
      && answers.coverages.every((value: unknown) => typeof value === 'string' && options.some((option) => option.value === value));
    const coverageLabels = requested.flatMap((value) => options.filter((option) => option.value === value).map((option) => option.label));
    const suggestions: LeadSuggestion[] = [];
    const add = (type: LeadSuggestionType, title: string, evidence: string, next_step: string, facts: unknown[], has_recorded_exposure = false): void => {
      const evidence_key = createHash('sha256').update(JSON.stringify([type, facts])).digest('hex');
      suggestions.push({ type, title, evidence, next_step, evidence_key, has_recorded_exposure, decision: null, decision_revision: null });
    };
    const websiteInterest = kind !== 'commercial' && typeof personalReview.coverage === 'string' && personalReview.coverage.trim()
      ? personalReview.coverage.trim().toLowerCase() === 'both' ? 'Home and auto' : personalReview.coverage.trim()
      : typeof guide.label === 'string' ? guide.label.trim() : '';
    const rawInterest = coverageLabels.length ? coverageLabels.join(', ') : websiteInterest || lead.primary_coverage?.trim()
      || (lead.line_of_business && !/^(personal|commercial|general request|business insurance|insurance)$/i.test(lead.line_of_business.trim())
        ? lead.line_of_business.trim() : '');
    const reported = rawInterest.length > 200 ? `${rawInterest.slice(0, 200)}…` : rawInterest;
    if (reported) add('requested_coverage', 'Review requested coverage',
      `Recorded interest: ${reported}.${coverageLabels.length && capturedDay ? ` Intake: ${capturedDay}.` : ''}`,
      'Confirm needs and existing coverage before preparing a quote.', [rawInterest]);
    const recorded = byLead.get(lead.id) ?? [];
    const count = (type: string): number => recorded.filter((asset) => asset.asset_type === type).length;
    const vehicles = count('vehicle'), properties = count('property'), equipment = count('equipment'), drivers = count('driver');
    const assetIds = (type: string): string[] => recorded.filter((asset) => asset.asset_type === type).map((asset) => asset.id ?? '').sort();
    const assetSource = (type: string): string => recorded.some((asset) => asset.asset_type === type && asset.source === 'account')
      ? 'on the lead or linked account' : 'on the lead';
    const examples = {
      vehicle: opportunityAssetExamples(recorded, 'vehicle'),
      property: opportunityAssetExamples(recorded, 'property'),
      equipment: opportunityAssetExamples(recorded, 'equipment'),
    };
    const detailsText = (values: string[]): string => values.length ? ` Recorded: ${values.join('; ')}.` : '';
    if (kind && coverageComplete && vehicles && !requested.includes(kind === 'personal' ? 'auto' : 'commercial_auto')) add(
      kind === 'personal' ? 'personal_auto' : 'commercial_auto', kind === 'personal' ? 'Review auto coverage' : 'Review commercial auto coverage',
      `${vehicles} ${vehicles === 1 ? 'vehicle is' : 'vehicles are'} recorded ${assetSource('vehicle')}.${detailsText(examples.vehicle)}`,
      'Confirm vehicle use and coverage held elsewhere.', [vehicles, assetIds('vehicle'), ...(examples.vehicle.length ? [examples.vehicle] : [])], true);
    if (kind === 'personal' && coverageComplete && properties && !requested.some((item) => ['home', 'renters', 'condo', 'landlord'].includes(item))) add(
      'property', 'Review property coverage', `${properties} ${properties === 1 ? 'property is' : 'properties are'} recorded ${assetSource('property')}.${detailsText(examples.property)}`,
      'Confirm ownership, use and existing coverage.', [properties, assetIds('property'), ...(examples.property.length ? [examples.property] : [])], true);
    if (kind === 'commercial' && coverageComplete && equipment && !requested.includes('inland_marine')) add(
      'equipment', 'Review equipment coverage', `${equipment} equipment ${equipment === 1 ? 'record is' : 'records are'} recorded ${assetSource('equipment')}.${detailsText(examples.equipment)}`,
      'Confirm equipment use and existing coverage.', [equipment, assetIds('equipment'), ...(examples.equipment.length ? [examples.equipment] : [])], true);
    const personalSubmission = kind === 'personal' || (!kind && typeof personalReview.coverage === 'string'
      && personalReview.coverage.trim().length > 0);
    const profile = personalSubmission ? opportunityProfile(null) : opportunityProfile(lead.form_payload, lead);
    const intakeBusiness = answers && isRecord(answers.business) ? answers.business : {};
    const employeeDate = typeof intakeBusiness.employees === 'string' && intakeBusiness.employees.trim() && capturedDay
      ? ` (${capturedDay})` : '';
    const employeeKey = !profile.hasEmployees ? 0
      : profile.employees && /^\d+$/.test(profile.employees) ? Number(profile.employees) : profile.employees;
    if (kind === 'commercial' && coverageComplete && profile.hasEmployees && !requested.includes('wc')) add(
      'workers_comp', 'Review workers’ compensation', `${profile.employees} ${profile.employees === '1' ? 'employee is' : 'employees are'} recorded${profile.industry ? ` for ${profile.industry}` : ''}${employeeDate}.`,
      'Confirm payroll, employee roles and existing coverage.', profile.industry ? [employeeKey, profile.industry] : [employeeKey], true);
    const employeeCount = profile.hasEmployees ? profile.employees : null;
    const exposureDetails = [
      vehicles ? `${vehicles} ${vehicles === 1 ? 'vehicle' : 'vehicles'}` : '',
      properties ? `${properties} ${properties === 1 ? 'property' : 'properties'}` : '',
      equipment ? `${equipment} equipment ${equipment === 1 ? 'record' : 'records'}` : '',
      drivers ? `${drivers} ${drivers === 1 ? 'driver' : 'drivers'}` : '',
    ].filter(Boolean);
    if (!coverageComplete && (exposureDetails.length || employeeCount)) {
      const location = recorded.some((asset) => asset.source === 'account' && ['vehicle', 'property', 'equipment', 'driver'].includes(asset.asset_type))
        ? 'on the lead or linked account' : 'on the lead';
      const evidence = [exposureDetails.length ? `Recorded ${location}: ${exposureDetails.join(', ')}.` : '',
        detailsText([...examples.vehicle, ...examples.property, ...examples.equipment]).trim(),
        employeeCount ? `${employeeCount} ${employeeCount === '1' ? 'employee is' : 'employees are'} recorded${profile.industry ? ` for ${profile.industry}` : ''}${employeeDate}.` : '']
        .filter(Boolean).join(' ');
      const assetDetails = [examples.vehicle, examples.property, examples.equipment];
      add('missing_coverage', 'Confirm coverage details', `${evidence} Requested coverage needs confirmation.`,
        'Confirm the requested and existing coverage before recommending a review.',
        [assetIds('vehicle'), assetIds('property'), assetIds('equipment'), assetIds('driver'), employeeKey,
          ...(employeeCount && profile.industry ? [profile.industry] : []),
          ...(assetDetails.some((values) => values.length) ? [assetDetails] : [])], true);
    }
    if (!suggestions.length) add('missing_coverage', 'Complete coverage details',
      'No requested coverage is identified on the lead.', 'Record the coverage requested before evaluating options.', []);
    const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${capturedDay}T00:00:00Z`)) / 86400000;
    const current = answers && isRecord(answers.current) ? answers.current : null;
    const expiration = current?.expiration;
    const renewalDates = age >= 0 && age <= 90 && isRenewalCalendarDate(expiration) ? [expiration] : [];
    result.push({ lead_id: lead.id, lead_name: lead.full_name, linked_account: !!lead.account_id,
      priority: leadPriority(today, renewalDates, suggestions), suggestions });
  }
  return result.sort((a, b) => compareOpportunityPriority(a.priority, b.priority)
    || a.lead_name.localeCompare(b.lead_name) || a.lead_id.localeCompare(b.lead_id));
}
