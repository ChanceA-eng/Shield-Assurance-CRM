import { COMMERCIAL_COVERAGES, PERSONAL_COVERAGES } from './agent-lead-intake';
import { isRecord } from './workspace-validation';

const object = (value: unknown): Record<string, unknown> => isRecord(value) ? value : {};
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

function kind(value: unknown): 'personal' | 'commercial' | null {
  const choice = text(value).toLowerCase().replace(/_/g, ' ');
  if (!choice) return null;
  if (/^(both|personal(?: insurance| auto)?|home\s*(?:and|&|\+|\/)\s*auto|auto\s*(?:and|&|\+|\/)\s*home)$/.test(choice)) return 'personal';
  if (/^(business|commercial)(?: insurance)?$/.test(choice)) return 'commercial';
  if (COMMERCIAL_COVERAGES.some((option) => option.label.toLowerCase() === choice
    || (option.value !== 'umbrella' && option.value.replace(/_/g, ' ') === choice))) return 'commercial';
  if (PERSONAL_COVERAGES.some((option) => option.value.replace(/_/g, ' ') === choice || option.label.toLowerCase() === choice)) return 'personal';
  return null;
}

export function leadHasCommercialContext(line: unknown, payload: unknown): boolean {
  const data = object(payload), intake = object(data.agent_intake);
  const metadata = object(data.metadata), context = object(data.lead_context);
  const personal = object(context.personalReview ?? metadata.personalReview);
  const business = object(metadata.businessReview ?? context.businessReview);
  const guide = object(metadata.guide), assets = object(metadata.assets), profile = object(data.profile);
  if (intake.kind === 'commercial') return true;
  if (intake.kind === 'personal') return false;
  const selections = [personal.coverage, guide.label, ...(Array.isArray(assets.bundleSelections) ? assets.bundleSelections : [])]
    .map(kind).filter(Boolean);
  const explicitBusiness = Boolean(text(business.businessName) || text(metadata.businessName) || text(data.business_name));
  if (selections.length) return explicitBusiness || selections.includes('commercial');
  if (explicitBusiness) return true;
  const submitted = [guide.category, data.primaryCoverage, data.primary_coverage, data.insurance_line, data.line_of_business, data.line]
    .map(kind).filter(Boolean);
  if (submitted.length) return submitted.includes('commercial');
  if (profile.kind === 'commercial') return true;
  if (profile.kind === 'personal' || profile.kind === 'personal_auto') return false;
  return kind(line) === 'commercial';
}
