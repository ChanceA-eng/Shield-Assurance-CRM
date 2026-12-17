import { isRecord } from './workspace-validation';

export interface OpportunityProfile {
  industry: string | null;
  employees: string | null;
  hasEmployees: boolean;
}

export interface OpportunityAsset {
  asset_type: string;
  details?: unknown;
}

export function opportunityAssetExamples(assets: OpportunityAsset[], kind: 'vehicle' | 'property' | 'equipment'): string[] {
  return assets.filter((asset) => asset.asset_type === kind && isRecord(asset.details))
    .map((asset) => {
      const details = asset.details;
      if (!isRecord(details)) return '';
      const fields = kind === 'vehicle' ? ['year', 'make', 'model'] : kind === 'property' ? ['use'] : ['description'];
      return fields.map((field) => {
        const value = details[field];
        return typeof value === 'string' ? value.trim().slice(0, 60) : '';
      }).filter(Boolean).join(' ');
    }).filter(Boolean).slice(0, 3);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
}

function positiveEmployees(value: string | null): boolean {
  if (!value) return false;
  const number = value.replace(/,/g, '').match(/^(\d+)(?:\s*(?:-|–|to)\s*(\d+))?$/i);
  return !!number && Number(number[1]) > 0 && (!number[2] || Number(number[2]) >= Number(number[1]));
}

export function opportunityProfile(value: unknown, fallback?: { industry?: string | null; est_employees?: string | null }): OpportunityProfile {
  const payload = isRecord(value) ? value : {};
  const intake = isRecord(payload.agent_intake) ? payload.agent_intake : payload;
  const answers = isRecord(intake.answers) ? intake.answers : {};
  const business = isRecord(answers.business) ? answers.business : {};
  const metadata = isRecord(payload.metadata) ? payload.metadata : {};
  const context = isRecord(payload.lead_context) ? payload.lead_context : {};
  const review = isRecord(metadata.businessReview) ? metadata.businessReview
    : isRecord(context.businessReview) ? context.businessReview : {};
  const profile = isRecord(payload.profile) ? payload.profile : {};
  const company = isRecord(profile.company) ? profile.company : {};
  const industry = text(business.business_type) ?? text(review.industry) ?? text(company.industry) ?? text(fallback?.industry);
  const employeeText = (input: unknown): string | null => typeof input === 'number' && Number.isSafeInteger(input) && input >= 0
    ? String(input) : text(input);
  const employees = employeeText(business.employees) ?? employeeText(review.employeeCount) ?? employeeText(company.employees) ?? employeeText(fallback?.est_employees);
  return { industry, employees, hasEmployees: positiveEmployees(employees) };
}
