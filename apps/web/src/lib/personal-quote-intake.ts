import { intakeDate } from './applicant-details';
import { WorkspaceError } from './record-scope';
import { isRecord } from './workspace-validation';
import type { PersonalIntake, IntakeSection } from './agent-lead-intake';

export interface QuoteField {
  key: string; label: string; type?: 'number' | 'date' | 'year'; max?: number; past?: boolean; options?: readonly string[];
}
export type QuoteAnswers = Record<string, string>;
export const YES_NO = ['Yes', 'No'] as const;
export const HOUSEHOLD_FIELDS: readonly QuoteField[] = [
  { key: 'name', label: 'Full name' }, { key: 'dob', label: 'Date of birth', type: 'date', past: true },
  { key: 'relationship', label: 'Relationship' },
  { key: 'role', label: 'Household role', options: ['Co-applicant', 'Resident', 'Co-applicant and resident'] },
  { key: 'driver_status', label: 'Driving status', options: ['Licensed driver', 'Permit', 'Not licensed', 'Excluded driver'] },
];
export const VEHICLE_QUOTE_FIELDS: readonly QuoteField[] = [
  { key: 'annual_mileage', label: 'Annual mileage', type: 'number', max: 500000 },
  { key: 'commute_miles', label: 'One-way commute miles', type: 'number', max: 1000 },
  { key: 'garaging_address', label: 'Garaging address (if different)' },
  { key: 'lienholder', label: 'Lienholder / loss payee' },
  { key: 'lienholder_address', label: 'Lienholder address' },
];
export const PROPERTY_QUOTE_FIELDS: readonly QuoteField[] = [
  { key: 'roof_year', label: 'Roof replacement year', type: 'year' },
  { key: 'square_feet', label: 'Square footage', type: 'number', max: 1000000 },
  { key: 'heating_year', label: 'Heating update year', type: 'year' },
  { key: 'plumbing_year', label: 'Plumbing update year', type: 'year' },
  { key: 'electrical_year', label: 'Electrical update year', type: 'year' },
  { key: 'trampoline', label: 'Trampoline', options: YES_NO },
  { key: 'dogs', label: 'Dogs on property', options: YES_NO },
  { key: 'has_mortgage', label: 'Mortgage on property', options: YES_NO },
  { key: 'mortgagee', label: 'Mortgagee / loss payee' },
  { key: 'mortgagee_address', label: 'Mortgagee address' },
];
export const INSURANCE_QUOTE_FIELDS: readonly QuoteField[] = [
  { key: 'mailing_address', label: 'Mailing address (if different)' },
  { key: 'years_with_carrier', label: 'Years with current carrier', type: 'number', max: 100 },
  { key: 'lapse', label: 'Coverage lapse in last 60 days', options: YES_NO },
  { key: 'lapse_days', label: 'Days without coverage', type: 'number', max: 60 },
  { key: 'lapse_reason', label: 'Lapse explanation' },
];
export const AUTO_LIMIT_FIELDS: readonly QuoteField[] = [
  { key: 'um_uim', label: 'Current UM / UIM limits' },
  { key: 'comprehensive', label: 'Current comprehensive deductible' },
  { key: 'collision', label: 'Current collision deductible' },
];
export const HOME_LIMIT_FIELDS: readonly QuoteField[] = [
  { key: 'dwelling', label: 'Current dwelling limit' },
  { key: 'liability', label: 'Current property liability limit' },
  { key: 'all_peril', label: 'Current all-peril deductible' },
  { key: 'wind_hail', label: 'Current wind / hail deductible' },
];
export const CLAIM_FIELDS: readonly QuoteField[] = [
  { key: 'date', label: 'Loss date', type: 'date', past: true },
  { key: 'coverage', label: 'Coverage', options: ['Auto', 'Home', 'Condo', 'Renters', 'Landlord', 'Other'] },
  { key: 'description', label: 'Loss / claim description' },
  { key: 'amount', label: 'Paid amount ($)', type: 'number', max: 100000000 },
  { key: 'status', label: 'Claim status', options: ['Open', 'Closed - paid', 'Closed - unpaid', 'Withdrawn', 'Unknown'] },
];
export const VIOLATION_FIELDS: readonly QuoteField[] = [
  { key: 'driver', label: 'Driver name' }, { key: 'date', label: 'Incident date', type: 'date', past: true },
  { key: 'type', label: 'Incident type', options: ['Accident - at fault', 'Accident - not at fault', 'Violation', 'Suspension', 'Other'] },
  { key: 'description', label: 'Incident description' },
];
export const DISCOUNT_FIELDS: readonly QuoteField[] = [
  { key: 'homeowner', label: 'Homeowner', options: YES_NO },
  { key: 'multi_policy', label: 'Multi-policy', options: YES_NO },
  { key: 'good_student', label: 'Good student', options: YES_NO },
  { key: 'driver_training', label: 'Defensive driving / driver training', options: YES_NO },
  { key: 'anti_theft', label: 'Anti-theft device', options: YES_NO },
  { key: 'alarm', label: 'Monitored alarm', options: YES_NO },
  { key: 'paperless', label: 'Paperless', options: YES_NO },
  { key: 'autopay', label: 'Auto-pay', options: YES_NO },
];
export const PERMISSION_FIELDS: readonly QuoteField[] = [
  { key: 'sms', label: 'SMS permission confirmed', options: YES_NO },
  { key: 'calls', label: 'Call permission confirmed', options: YES_NO },
  { key: 'mvr', label: 'MVR authorization confirmed', options: YES_NO },
  { key: 'clue', label: 'CLUE authorization confirmed', options: YES_NO },
  { key: 'insurance_score', label: 'Insurance-score authorization confirmed', options: YES_NO },
  { key: 'evidence', label: 'Authorization source / evidence reference' },
];
export interface PersonalQuoteDetails {
  household_reviewed: string; household: QuoteAnswers[];
  claims_status: string; claims: QuoteAnswers[];
  violations_status: string; violations: QuoteAnswers[];
  insurance: QuoteAnswers; discounts: QuoteAnswers; permissions: QuoteAnswers;
}
export const emptyPersonalQuoteDetails = (): PersonalQuoteDetails => ({
  household_reviewed: '', household: [], claims_status: '', claims: [], violations_status: '', violations: [],
  insurance: {}, discounts: {}, permissions: {},
});

export function validateQuoteAnswers(value: unknown, fields: readonly QuoteField[]): QuoteAnswers {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new WorkspaceError('Quote details must be an object.', 400);
  const result: QuoteAnswers = {};
  for (const field of fields) {
    const raw = value[field.key];
    if (raw === undefined || raw === '') continue;
    if (typeof raw !== 'string' || raw.length > 500) throw new WorkspaceError(`${field.label} must be text of at most 500 characters.`, 400);
    const text = raw.trim();
    if (!text) continue;
    if (field.options && !field.options.includes(text)) throw new WorkspaceError(`Choose a valid ${field.label.toLowerCase()}.`, 400);
    if (field.type === 'number' && (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) > (field.max ?? 100000000))) {
      throw new WorkspaceError(`${field.label} must be a non-negative number up to ${field.max ?? 100000000}.`, 400);
    }
    if (field.type === 'year' && (!/^\d{4}$/.test(text) || Number(text) < 1700 || Number(text) > new Date().getUTCFullYear())) {
      throw new WorkspaceError(`${field.label} must be a valid year, not in the future.`, 400);
    }
    result[field.key] = field.type === 'date' ? intakeDate(text, field.label, field.past) : text;
  }
  return result;
}
export function validatePersonalQuoteDetails(value: unknown): PersonalQuoteDetails {
  if (value !== undefined && !isRecord(value)) throw new WorkspaceError('Personal quote details must be an object.', 400);
  const record = value ?? {};
  const rows = (key: string, fields: readonly QuoteField[]): QuoteAnswers[] => {
    const list = record[key] ?? [];
    if (!Array.isArray(list) || list.length > 30) throw new WorkspaceError(`Add at most 30 ${key}.`, 400);
    return list.map((item) => validateQuoteAnswers(item, fields)).filter((item) => Object.keys(item).length);
  };
  const statuses = validateQuoteAnswers(record, [
    { key: 'household_reviewed', label: 'Household reviewed', options: YES_NO },
    { key: 'claims_status', label: 'Claims in last 5 years', options: YES_NO },
    { key: 'violations_status', label: 'Incidents in last 5 years', options: YES_NO },
  ]);
  const result = {
    household_reviewed: statuses.household_reviewed ?? '', household: rows('household', HOUSEHOLD_FIELDS),
    claims_status: statuses.claims_status ?? '', claims: rows('claims', CLAIM_FIELDS),
    violations_status: statuses.violations_status ?? '', violations: rows('violations', VIOLATION_FIELDS),
    insurance: validateQuoteAnswers(record.insurance, [...INSURANCE_QUOTE_FIELDS, ...AUTO_LIMIT_FIELDS, ...HOME_LIMIT_FIELDS]),
    discounts: validateQuoteAnswers(record.discounts, DISCOUNT_FIELDS),
    permissions: validateQuoteAnswers(record.permissions, PERMISSION_FIELDS),
  };
  if (PERMISSION_FIELDS.some((field) => result.permissions[field.key] === 'Yes') && !result.permissions.evidence) {
    throw new WorkspaceError('Add the authorization source or evidence reference for confirmed permissions.', 400);
  }
  if (result.claims_status === 'No' && result.claims.length || result.violations_status === 'No' && result.violations.length) {
    throw new WorkspaceError('Remove incident rows or change the history answer to Yes.', 400);
  }
  return result;
}
export function quoteAnswerFields(answers: QuoteAnswers | undefined, fields: readonly QuoteField[]): Array<{ label: string; value: string }> {
  return fields.flatMap((field) => answers?.[field.key] ? [{ label: field.label, value: answers[field.key] }] : []);
}
export function personalQuoteSections(details: PersonalQuoteDetails): IntakeSection[] {
  return [
    { title: 'Household review', fields: [{ label: 'Household reviewed', value: details.household_reviewed || 'Not recorded' }] },
    ...details.household.map((row, i) => ({ title: `Household member ${i + 1}`, fields: quoteAnswerFields(row, HOUSEHOLD_FIELDS) })),
    { title: 'Insurance continuity, limits & deductibles', fields: quoteAnswerFields(details.insurance, [...INSURANCE_QUOTE_FIELDS, ...AUTO_LIMIT_FIELDS, ...HOME_LIMIT_FIELDS]) },
    { title: 'Loss & driving history (last 5 years)', fields: [
      { label: 'Claims', value: details.claims_status || 'Not recorded' },
      { label: 'Accidents / violations', value: details.violations_status || 'Not recorded' },
    ] },
    ...details.claims.map((row, i) => ({ title: `Claim ${i + 1}`, fields: quoteAnswerFields(row, CLAIM_FIELDS) })),
    ...details.violations.map((row, i) => ({ title: `Driving incident ${i + 1}`, fields: quoteAnswerFields(row, VIOLATION_FIELDS) })),
    { title: 'Potential discounts (unverified)', fields: quoteAnswerFields(details.discounts, DISCOUNT_FIELDS) },
    { title: 'Agent-recorded permission evidence', fields: quoteAnswerFields(details.permissions, PERMISSION_FIELDS) },
  ].filter((section) => section.fields.length);
}

export function personalQuoteMissing(intake: PersonalIntake): string[] {
  const missing: string[] = [];
  const details = intake.quote_details ?? emptyPersonalQuoteDetails();
  const currentlyInsured = intake.current.carrier !== 'Not currently insured';
  const need = (condition: unknown, label: string): void => { if (!condition) missing.push(label); };
  need(intake.coverages.length, 'Coverage selection');
  need(intake.dob || intake.additional_details?.dob, 'Applicant date of birth');
  need(details.household_reviewed === 'Yes', 'Household / co-applicant review');
  details.household.forEach((row, i) => {
    for (const field of HOUSEHOLD_FIELDS) need(row[field.key], `Household member ${i + 1}: ${field.label}`);
  });
  need(intake.additional_details?.requested_effective, 'Requested effective date');
  need(intake.current.carrier, 'Current carrier (or confirm no prior insurance)');
  need(details.insurance.lapse, 'Coverage lapse history');
  if (currentlyInsured) need(details.insurance.years_with_carrier, 'Years with carrier');
  need(details.claims_status, 'Claims history (last 5 years)');
  if (details.claims_status === 'Yes') {
    need(details.claims.length, 'Claim details');
    details.claims.forEach((row, i) => CLAIM_FIELDS.forEach((field) => need(row[field.key], `Claim ${i + 1}: ${field.label}`)));
  }
  if (details.insurance.lapse === 'Yes') {
    need(details.insurance.lapse_days, 'Lapse duration'); need(details.insurance.lapse_reason, 'Lapse explanation');
  }
  if (intake.coverages.includes('auto')) {
    need(intake.drivers.length, 'Drivers'); need(intake.vehicles.length, 'Vehicles');
    if (currentlyInsured) {
      need(intake.prior_limits, 'Current auto liability limits');
      AUTO_LIMIT_FIELDS.forEach((field) => need(details.insurance[field.key], field.label));
    }
    need(details.violations_status, 'Accident / violation history (last 5 years)');
    if (details.violations_status === 'Yes') {
      need(details.violations.length, 'Accident / violation details');
      details.violations.forEach((row, i) => VIOLATION_FIELDS.forEach((field) => need(row[field.key], `Driving incident ${i + 1}: ${field.label}`)));
    }
    intake.drivers.forEach((driver, i) => {
      for (const [label, value] of [['DOB', driver.dob], ['license number', driver.license_number], ['license state', driver.license_state]]) need(value, `Driver ${i + 1}: ${label}`);
    });
    intake.vehicles.forEach((vehicle, i) => {
      need(vehicle.vin || vehicle.year && vehicle.make && vehicle.model, `Vehicle ${i + 1}: VIN or year / make / model`);
      need(vehicle.use, `Vehicle ${i + 1}: use`); need(vehicle.quote_details?.annual_mileage, `Vehicle ${i + 1}: annual mileage`);
      if (vehicle.use === 'Commute') need(vehicle.quote_details?.commute_miles, `Vehicle ${i + 1}: commute distance`);
      if (vehicle.ownership === 'Financed' || vehicle.ownership === 'Leased') need(vehicle.quote_details?.lienholder, `Vehicle ${i + 1}: lienholder / loss payee`);
    });
  }
  if (intake.coverages.some((coverage) => ['home', 'condo', 'landlord', 'renters'].includes(coverage))) {
    need(intake.properties.length, 'Property details');
    const building = intake.coverages.some((coverage) => ['home', 'condo', 'landlord'].includes(coverage));
    if (currentlyInsured) HOME_LIMIT_FIELDS.filter((field) => building || ['liability', 'all_peril'].includes(field.key))
      .forEach((field) => need(details.insurance[field.key], field.label));
    intake.properties.forEach((property, i) => {
      if (building) {
        for (const [label, value] of [['year built', property.year_built], ['roof material', property.roof], ['construction', property.construction], ['pool', property.has_pool]]) need(value, `Property ${i + 1}: ${label}`);
        for (const field of PROPERTY_QUOTE_FIELDS.filter((field) => !field.key.startsWith('mortgagee'))) need(property.quote_details?.[field.key], `Property ${i + 1}: ${field.label}`);
        if (property.quote_details?.has_mortgage === 'Yes') {
          need(property.quote_details.mortgagee, `Property ${i + 1}: mortgagee`); need(property.quote_details.mortgagee_address, `Property ${i + 1}: mortgagee address`);
        }
      }
      if (property.quote_details?.dogs === 'Yes') need(property.dog_breed, `Property ${i + 1}: dog breed`);
    });
  }
  return missing;
}
