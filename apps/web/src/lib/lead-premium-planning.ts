import { isRecord } from './workspace-validation';

export const PLANNING_ESTIMATE_VERSION = 'website-profile-benchmarks-2026-12';

export interface PlanningLead {
  state?: string | null;
  line_of_business?: string | null;
  primary_coverage?: string | null;
  industry?: string | null;
  business?: string | null;
  est_employees?: string | null;
  est_revenue?: string | null;
  bundles?: unknown;
  form_payload?: unknown;
}

export type PlanningEstimateReason = 'missing_coverage' | 'unsupported_coverage' | 'invalid_birth_date' | 'unsupported_age';

export type PlanningEstimate =
  | { status: 'ready'; annual_premium: number; model_version: string; coverages: string[]; inferred: boolean; issue?: PlanningEstimateReason }
  | { status: 'unavailable'; reason: PlanningEstimateReason };

type Coverage = 'auto' | 'home' | 'renters' | 'condo' | 'landlord' | 'motorcycle' | 'life' | 'personal_umbrella' | 'boat' | 'rv' | 'rv_boat' | 'gl' | 'bop' | 'wc'
  | 'commercial_auto' | 'commercial_property' | 'professional' | 'cyber' | 'commercial_umbrella' | 'inland_marine' | 'liquor' | 'bonds' | 'baseline';

const commercial: Record<string, Coverage> = {
  gl: 'gl', bop: 'bop', wc: 'wc', commercial_auto: 'commercial_auto', property: 'commercial_property',
  professional: 'professional', cyber: 'cyber', umbrella: 'commercial_umbrella', inland_marine: 'inland_marine', liquor: 'liquor', bonds: 'bonds',
};
const personal: Record<string, Coverage> = {
  auto: 'auto', home: 'home', renters: 'renters', condo: 'condo', landlord: 'landlord', motorcycle: 'motorcycle',
  life: 'life', umbrella: 'personal_umbrella', rv_boat: 'rv_boat',
};

function coverageFromText(value: string, commercialLead: boolean): Coverage | null {
  const text = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (/^(personal auto|auto|automobile|car)( insurance)?$/.test(text)) return commercialLead ? 'commercial_auto' : 'auto';
  if (/^(home|homeowners?|home owners?)( insurance)?$/.test(text)) return 'home';
  if (/^renters?( insurance)?$/.test(text)) return 'renters';
  if (/^(condo|condominium)( insurance)?$/.test(text)) return 'condo';
  if (/^(landlord|rental dwelling|landlord rental dwelling)( insurance)?$/.test(text)) return 'landlord';
  if (/^motorcycle( insurance)?$/.test(text)) return 'motorcycle';
  if (/^(boat|watercraft|personal watercraft)( insurance)?$/.test(text)) return 'boat';
  if (/^(rv|motorhome|travel trailer|recreational vehicle)( insurance)?$/.test(text)) return 'rv';
  if (/^rv boat( insurance)?$/.test(text)) return 'rv_boat';
  if (/^life( insurance)?$/.test(text)) return 'life';
  if (/^(personal umbrella|umbrella)( insurance)?$/.test(text)) return commercialLead ? 'commercial_umbrella' : 'personal_umbrella';
  if (/^(general liability|commercial general liability|gl)( insurance)?$/.test(text)) return 'gl';
  if (/^(business owners? policy|businessowners? policy|bop)( insurance)?$/.test(text)) return 'bop';
  if (/^(workers?( s)? (comp|compensation)|wc)( insurance)?$/.test(text)) return 'wc';
  if (/^(commercial auto|business auto)( insurance)?$/.test(text)) return 'commercial_auto';
  if (/^(commercial property|business property)( insurance)?$/.test(text)) return 'commercial_property';
  if (/^(professional|professional liability|professional e o|errors and omissions|e o)( insurance)?$/.test(text)) return 'professional';
  if (/^(cyber|cyber liability)( insurance)?$/.test(text)) return 'cyber';
  if (/^(commercial umbrella|commercial excess)( insurance)?$/.test(text)) return 'commercial_umbrella';
  if (/^(inland marine|tools and equipment|tools equipment inland marine)( insurance)?$/.test(text)) return 'inland_marine';
  if (/^liquor liability( insurance)?$/.test(text)) return 'liquor';
  if (/^(surety )?bonds?$/.test(text)) return 'bonds';
  return null;
}

function exposureAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase().replace(/,/g, '').replace(/\$/g, '').replace(/\s+/g, ' ');
  const number = '(\\d+(?:\\.\\d+)?)\\s*(k|m|million|thousand)?';
  const parse = (amount: string, unit: string | undefined): number =>
    Number(amount) * (unit === 'm' || unit === 'million' ? 1_000_000 : unit === 'k' || unit === 'thousand' ? 1_000 : 1);
  const range = text.match(new RegExp(`^${number}\\s*(?:-|–|to)\\s*${number}$`));
  if (range) {
    const lower = parse(range[1], range[2] || range[4]);
    const upper = parse(range[3], range[4]);
    return lower <= upper && Number.isSafeInteger(Math.ceil(upper)) ? (lower + upper) / 2 : null;
  }
  const upper = text.match(new RegExp(`^(?:under|less than|up to|<|<=)\\s*${number}$`));
  if (upper) {
    const limit = parse(upper[1], upper[2]);
    return Number.isSafeInteger(Math.ceil(limit)) ? limit / 2 : null;
  }
  const single = text.match(new RegExp(`^${number}$`));
  if (!single) return null;
  const amount = parse(single[1], single[2]);
  return Number.isSafeInteger(Math.ceil(amount)) ? amount : null;
}

function firstExposure(...values: unknown[]): number | null {
  for (const value of values) {
    const amount = exposureAmount(value);
    if (amount !== null) return amount;
  }
  return null;
}

export function estimateLeadPlanningPremium(lead: PlanningLead, now = new Date()): PlanningEstimate {
  const payload = isRecord(lead.form_payload) ? lead.form_payload : {};
  const intake = isRecord(payload.agent_intake) ? payload.agent_intake : {};
  const answers = isRecord(intake.answers) ? intake.answers : {};
  const business = isRecord(answers.business) ? answers.business : {};
  const profile = isRecord(payload.profile) ? payload.profile : {};
  const company = isRecord(profile.company) ? profile.company : {};
  const dot = isRecord(profile.dot) ? profile.dot : {};
  const financials = isRecord(profile.financials_990) ? profile.financials_990 : {};
  const metadata = isRecord(payload.metadata) ? payload.metadata : {};
  const assets = isRecord(metadata.assets) ? metadata.assets : {};
  const context = isRecord(payload.lead_context) ? payload.lead_context : {};
  const websiteBusiness = isRecord(metadata.businessReview) ? metadata.businessReview
    : isRecord(context.businessReview) ? context.businessReview : {};
  const websitePersonal = isRecord(context.personalReview) ? context.personalReview
    : isRecord(metadata.personalReview) ? metadata.personalReview : {};
  const guide = isRecord(metadata.guide) ? metadata.guide : {};
  const websiteAuto = isRecord(assets.auto) ? assets.auto : {};
  const websiteHome = isRecord(assets.home) ? assets.home : {};
  const submittedLine = [lead.line_of_business, payload.insurance_line, payload.line_of_business, payload.line]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0) ?? '';
  const personalReviewSelected = typeof websitePersonal.coverage === 'string' && websitePersonal.coverage.trim().length > 0;
  const personalLead = intake.kind === 'personal' || (intake.kind !== 'commercial'
    && (personalReviewSelected || /^personal( insurance)?$/i.test(submittedLine.trim())));
  const commercialLead = !personalLead && (intake.kind === 'commercial'
    || /^(commercial|business)( insurance)?$/i.test(submittedLine.trim()) || !!lead.industry?.trim() || !!lead.business?.trim()
    || [websiteBusiness.businessName, websiteBusiness.industry, websiteBusiness.employeeCount]
      .some((value) => typeof value === 'string' && value.trim().length > 0));
  const employees = firstExposure(business.employees, lead.est_employees, company.employees, websiteBusiness.employeeCount, websiteBusiness.employees);
  const revenue = firstExposure(business.annual_revenue, lead.est_revenue, company.sales_range, financials.revenue);
  const payroll = firstExposure(business.annual_payroll);
  const commercialVehicles = firstExposure(dot.units, websiteBusiness.vehicles);
  const requested = Array.isArray(answers.coverages) ? answers.coverages : [];
  let coverages: Coverage[];
  let inferred = false;
  let issue: PlanningEstimateReason | undefined;
  if (requested.length) {
    const options = intake.kind === 'personal' ? personal : intake.kind === 'commercial' ? commercial : {};
    const mapped = requested.map((value) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, value)
      ? options[value] : undefined);
    coverages = mapped.filter((value): value is Coverage => !!value);
    if (mapped.some((value) => !value)) { coverages.push('baseline'); issue = 'unsupported_coverage'; inferred = true; }
  } else {
    const raw = lead.primary_coverage?.trim() || submittedLine.trim();
    const personalChoice = typeof websitePersonal.coverage === 'string' ? websitePersonal.coverage.trim().toLowerCase() : '';
    const websiteChoices = /^(both|home\s*(?:and|&|\+|\/)\s*auto|auto\s*(?:and|&|\+|\/)\s*home)$/.test(personalChoice)
      ? ['home', 'auto'] : [personalChoice, guide.label, guide.category, payload.primaryCoverage, payload.primary_coverage,
        payload.insurance_line, payload.line_of_business, payload.line];
    const identified = coverageFromText(raw, commercialLead);
    const websiteCoverages = websiteChoices.map((choice) => typeof choice === 'string' ? coverageFromText(choice, commercialLead) : null)
      .filter((choice): choice is Coverage => choice !== null);
    const bundles = Array.isArray(lead.bundles) && lead.bundles.length ? lead.bundles
      : Array.isArray(assets.bundleSelections) ? assets.bundleSelections : [];
    const bundleCoverages = bundles.map((bundle) => typeof bundle === 'string' ? coverageFromText(bundle, commercialLead) : null);
    if (bundleCoverages.some((coverage) => !coverage)) { issue = 'unsupported_coverage'; inferred = true; }
    const identifiedBundles = bundleCoverages.filter((coverage): coverage is Coverage => coverage !== null);
    if (identified) coverages = [identified, ...(personalChoice ? websiteCoverages : [])];
    else if (websiteCoverages.length) coverages = websiteCoverages;
    else if ((!raw || /^(personal|commercial|business)( insurance)?$|^general request$/i.test(raw)) && identifiedBundles.length) {
      coverages = [];
    }
    else if (commercialLead && (!raw || /^(commercial|business)( insurance)?$|^general request$/i.test(raw))) {
      coverages = ['gl'];
      if ((employees !== null && employees > 0) || (payroll !== null && payroll > 0)) coverages.push('wc');
      if (commercialVehicles !== null && commercialVehicles > 0) coverages.push('commercial_auto');
      inferred = true;
    } else if ((!raw || /^(personal( insurance)?|general request)$/i.test(raw))
      && (['year', 'make', 'model', 'vin'].some((key) => typeof websiteAuto[key] === 'string' && websiteAuto[key].trim())
        || ['year', 'make', 'model'].some((key) => typeof websitePersonal[key] === 'string' && websitePersonal[key].trim())
        || Array.isArray(answers.vehicles) && answers.vehicles.some((vehicle) => isRecord(vehicle)
          && ['year', 'make', 'model', 'vin'].some((key) => typeof vehicle[key] === 'string' && vehicle[key].trim())))) {
      coverages = ['auto'];
      inferred = true;
    }
    else if ((!raw || /^(personal( insurance)?|general request)$/i.test(raw))
      && typeof websiteHome.address === 'string' && websiteHome.address.trim()) {
      coverages = ['home']; inferred = true;
    } else {
      coverages = ['baseline'];
      issue = !raw || /^(personal|commercial|business)( insurance)?$|^general request$/i.test(raw)
        ? 'missing_coverage' : 'unsupported_coverage';
      inferred = true;
    }
    coverages.push(...identifiedBundles);
    if (bundleCoverages.some((coverage) => !coverage)) coverages.push('baseline');
  }
  coverages = [...new Set(coverages)];
  if (coverages.includes('bop')) coverages = coverages.filter((item) => item !== 'gl' && item !== 'commercial_property');
  const contact = isRecord(answers.contact) ? answers.contact : {};
  const state = typeof contact.state === 'string' && contact.state.trim() ? contact.state.trim().toUpperCase() : lead.state?.trim().toUpperCase();
  const vehicles = Array.isArray(answers.vehicles) ? answers.vehicles.filter((vehicle) => isRecord(vehicle)
    && ['year', 'make', 'model', 'vin'].some((key) => typeof vehicle[key] === 'string' && vehicle[key].trim())).length
    : ['year', 'make', 'model', 'vin'].some((key) => typeof websiteAuto[key] === 'string' && websiteAuto[key].trim())
      || ['year', 'make', 'model'].some((key) => typeof websitePersonal[key] === 'string' && websitePersonal[key].trim()) ? 1 : 0;
  const group = typeof business.industry_group === 'string' ? business.industry_group : '';
  const industry = `${lead.industry ?? ''} ${typeof company.industry === 'string' ? company.industry : ''} ${typeof business.business_type === 'string' ? business.business_type : ''} ${typeof websiteBusiness.industry === 'string' ? websiteBusiness.industry : ''}`.toLowerCase();
  const construction = group === 'construction' || /\b(construction|contractor|roofing|electrician|plumbing)\b/.test(industry);
  const plumbing = /\b(plumb(?:ing|er|ers)?|pipefit)/.test(industry);
  const office = /\b(office|consulting|consultant|accounting|software|technology)\b/.test(industry);
  const scale = revenue !== null && revenue > 0 ? Math.max(0.5, Math.min(20, Math.sqrt(revenue / 250_000)))
    : employees !== null && employees > 0 ? Math.max(0.5, Math.min(20, Math.sqrt(employees / 3))) : 1;
  const estimatedPayroll = payroll ?? (employees !== null && employees > 0 ? employees * (plumbing ? 63_800 : 50_980) : null);
  const dob = typeof answers.dob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(answers.dob) ? new Date(`${answers.dob}T00:00:00Z`) : null;
  const validDob = !!dob && Number.isFinite(dob.getTime()) && dob.toISOString().slice(0, 10) === answers.dob;
  if (coverages.includes('life') && typeof answers.dob === 'string' && answers.dob.trim() && !validDob) {
    issue = 'invalid_birth_date'; inferred = true;
  }
  const age = dob && validDob
    ? now.getUTCFullYear() - dob.getUTCFullYear()
      - (now.toISOString().slice(5, 10) < dob.toISOString().slice(5, 10) ? 1 : 0) : 40;
  const life = age >= 15 && age <= 74
    ? ({ 20: 192, 30: 198, 40: 300, 50: 723, 60: 1988, 70: 8801 } as Record<number, number>)[Math.max(20, Math.min(70, Math.round(age / 10) * 10))]
    : null;
  if (coverages.includes('life') && life === null) { issue = 'unsupported_age'; inferred = true; }
  const boat = state && ['AR', 'IL', 'IN', 'IA', 'KS', 'ME', 'MI', 'MN', 'MO', 'MT', 'NE', 'NH', 'PA', 'SD', 'UT', 'VT', 'WI'].includes(state)
    ? 307.01 : state && ['AL', 'AK', 'CA', 'CT', 'DE', 'FL', 'HI', 'LA', 'MD', 'MA', 'MS', 'NJ', 'NY', 'RI', 'SC', 'TX'].includes(state)
      ? 662.51 : 413.34;
  const rv = state === 'AZ' ? 820.38 : 823;
  const annual: Record<Coverage, number> = {
    auto: (state === 'AZ' ? 1471.24 : 1431.63) * Math.max(vehicles, 1),
    home: state === 'AZ' ? 2148 : 2736, renters: 240, condo: state === 'AZ' ? 935 : 510,
    landlord: state === 'AZ' ? 1715 : 2643, motorcycle: 364, life: life ?? 300, personal_umbrella: 383,
    boat, rv, rv_boat: (boat + rv) / 2,
    gl: (plumbing ? 1768 : construction ? 1069 : 538) * scale,
    bop: (plumbing ? 2559 : construction ? 1500 : 990) * scale,
    wc: estimatedPayroll !== null && estimatedPayroll > 0
      ? Math.max(500, estimatedPayroll * (plumbing ? 0.03 : construction ? 0.04 : office ? 0.005 : 0.015))
      : construction ? 2101 : 648,
    commercial_auto: (/\b(towing|tow truck)\b/.test(industry) ? 7272
      : /\b(trucking|freight|haulage)\b/.test(industry) ? 11112
        : plumbing ? 3415 : construction ? 3120 : 3312) * Math.max(commercialVehicles ?? 1, 1),
    commercial_property: 1296,
    professional: 1056, cyber: 1548, commercial_umbrella: 1032, inland_marine: 576, liquor: 492, bonds: construction ? 108 : 100,
    baseline: commercialLead ? 538 : ((state === 'AZ' ? 1471.24 + 2148 : 1431.63 + 2736) / 2),
  };
  return { status: 'ready', annual_premium: Math.round(coverages.reduce((sum, coverage) => sum + annual[coverage], 0) * 100) / 100,
    model_version: PLANNING_ESTIMATE_VERSION, coverages, inferred, ...(issue ? { issue } : {}) };
}
