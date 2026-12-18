import { quoteAnswerFields, validateQuoteAnswers, YES_NO, type QuoteAnswers, type QuoteField } from './personal-quote-intake';
import { isRecord } from './workspace-validation';
import { WorkspaceError } from './record-scope';
import { US_STATES, type CommercialIntake, type IntakeSection } from './agent-lead-intake';

const yesNo = (key: string, label: string): QuoteField => ({ key, label, options: YES_NO });
const number = (key: string, label: string, max = 100000000): QuoteField => ({ key, label, type: 'number', max });
export const OWNER_FIELDS: readonly QuoteField[] = [
  { key: 'name', label: 'Principal / owner name' }, number('ownership', 'Ownership (%)', 100),
];
export const TRADE_FIELDS: readonly QuoteField[] = [
  number('subcontracted', 'Subcontracted work (%)', 100), yesNo('subcontractor_coi', 'Subcontractor COIs verified'),
  number('residential', 'Residential work (%)', 100), number('commercial', 'Commercial work (%)', 100),
  number('remodel', 'Remodel work (%)', 100), number('new_construction', 'New ground-up work (%)', 100),
  yesNo('hot_work', 'Hot work'), yesNo('roofing_torch', 'Roofing / torch work'),
  number('roofing_height', 'Maximum roofing height (feet)', 10000), yesNo('excavation', 'Underground excavation'),
];
export const FLEET_FIELDS: readonly QuoteField[] = [
  number('vehicle_count', 'Vehicle count', 100000), number('radius_miles', 'Operating radius (miles)', 100000),
  yesNo('hired_auto', 'Hired auto exposure'), yesNo('non_owned_auto', 'Non-owned auto exposure'),
  { key: 'mvr_note', label: 'Driver / MVR notes' },
];
export const COMMERCIAL_VEHICLE_FIELDS: readonly QuoteField[] = [
  number('gvw', 'Gross vehicle weight (lbs)', 1000000), { key: 'garaging_zip', label: 'Garaging ZIP' },
];
export const COMMERCIAL_DRIVER_FIELDS: readonly QuoteField[] = [
  { key: 'name', label: 'Name' }, { key: 'license_number', label: 'License number' },
  { key: 'license_state', label: 'License state' }, { key: 'license_class', label: 'License class / CDL' },
  yesNo('cdl', 'CDL confirmed'), { key: 'mvr', label: 'MVR status / notes' },
];
export const LOCATION_FIELDS: readonly QuoteField[] = [
  { key: 'address', label: 'Location address' }, { key: 'occupancy', label: 'Occupancy / use' },
  { key: 'ownership', label: 'Building occupancy', options: ['Owned', 'Leased', 'Other'] },
  { key: 'construction', label: 'Construction class / type' }, number('square_feet', 'Square footage', 100000000),
  { key: 'year_built', label: 'Year built', type: 'year' }, { key: 'roof_year', label: 'Roof replacement year', type: 'year' },
  yesNo('sprinklers', 'Sprinklers'), yesNo('alarm', 'Monitored alarm'),
  { key: 'protection_class', label: 'Protection class' }, number('building_limit', 'Building limit ($)'),
  number('bpp_limit', 'Business personal property limit ($)'), number('business_income', 'Business income limit ($)'),
];
export const WC_FIELDS: readonly QuoteField[] = [
  number('experience_mod', 'Experience modification factor', 100), yesNo('out_of_state', 'Out-of-state work'),
  { key: 'out_of_state_notes', label: 'Out-of-state work details' },
];
export const WC_PAYROLL_FIELDS: readonly QuoteField[] = [
  { key: 'state', label: 'State' }, { key: 'class_code', label: 'Governing class code' }, number('payroll', 'Annual payroll ($)'),
];
export const WC_OFFICER_FIELDS: readonly QuoteField[] = [
  { key: 'name', label: 'Officer name' }, { key: 'state', label: 'State' },
  { key: 'status', label: 'WC officer status', options: ['Included', 'Excluded', 'Undetermined'] },
];
export const PRIOR_FIELDS: readonly QuoteField[] = [
  yesNo('cancellation', 'Prior cancellation / non-renewal'), { key: 'cancellation_notes', label: 'Cancellation / non-renewal details' },
  yesNo('loss_runs', 'Loss runs available'), { key: 'gl_limits', label: 'Current GL limits / deductibles' },
  { key: 'auto_limits', label: 'Current auto limits / deductibles' }, { key: 'wc_limits', label: 'Current WC limits / deductibles' },
];
export const LOSS_FIELDS: readonly QuoteField[] = [
  { key: 'year', label: 'Loss year', type: 'year' }, { key: 'coverage', label: 'Coverage' },
  number('claim_count', 'Claim count', 100000), number('paid', 'Paid amount ($)'),
  number('reserve', 'Open reserve ($)'), { key: 'details', label: 'Loss details / status' },
];
export const ENDORSEMENT_FIELDS: readonly QuoteField[] = [
  yesNo('additional_insured', 'Additional insured requested'), yesNo('waiver', 'Waiver of subrogation requested'),
  yesNo('primary_noncontributory', 'Primary & non-contributory requested'),
];
export const CONTACT_FIELDS: readonly QuoteField[] = [
  { key: 'name', label: 'Name' }, { key: 'role', label: 'Role', options: ['COI requester', 'Accounts payable', 'Risk contact', 'Other'] },
  { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' },
];
export const SPECIALTY_FIELDS: readonly QuoteField[] = [
  yesNo('phi', 'Handles protected health information'), yesNo('mfa', 'MFA in use'),
  yesNo('backups', 'Backups tested'), { key: 'cyber_controls', label: 'Other cyber controls' },
  number('liquor_receipts', 'Liquor share of receipts (%)', 100),
];
export interface CommercialQuoteDetails {
  owners: QuoteAnswers[]; trade: QuoteAnswers; fleet: QuoteAnswers; drivers: QuoteAnswers[];
  locations: QuoteAnswers[]; wc: QuoteAnswers; payroll: QuoteAnswers[]; officers: QuoteAnswers[];
  prior: QuoteAnswers; losses: QuoteAnswers[]; endorsements: QuoteAnswers; contacts: QuoteAnswers[]; specialty: QuoteAnswers;
}
export const emptyCommercialQuoteDetails = (): CommercialQuoteDetails => ({
  owners: [], trade: {}, fleet: {}, drivers: [], locations: [], wc: {}, payroll: [], officers: [],
  prior: {}, losses: [], endorsements: {}, contacts: [], specialty: {},
});

export function validateCommercialQuoteDetails(value: unknown): CommercialQuoteDetails {
  if (value !== undefined && !isRecord(value)) throw new WorkspaceError('Commercial quote details must be an object.', 400);
  const record = value ?? {};
  const rows = (key: string, fields: readonly QuoteField[]): QuoteAnswers[] => {
    const list = record[key] ?? [];
    if (!Array.isArray(list) || list.length > 30) throw new WorkspaceError(`Add at most 30 ${key}.`, 400);
    return list.map((item) => validateQuoteAnswers(item, fields)).filter((item) => Object.keys(item).length);
  };
  const result = {
    owners: rows('owners', OWNER_FIELDS), trade: validateQuoteAnswers(record.trade, TRADE_FIELDS),
    fleet: validateQuoteAnswers(record.fleet, FLEET_FIELDS), drivers: rows('drivers', COMMERCIAL_DRIVER_FIELDS),
    locations: rows('locations', LOCATION_FIELDS), wc: validateQuoteAnswers(record.wc, WC_FIELDS),
    payroll: rows('payroll', WC_PAYROLL_FIELDS), officers: rows('officers', WC_OFFICER_FIELDS),
    prior: validateQuoteAnswers(record.prior, PRIOR_FIELDS), losses: rows('losses', LOSS_FIELDS),
    endorsements: validateQuoteAnswers(record.endorsements, ENDORSEMENT_FIELDS), contacts: rows('contacts', CONTACT_FIELDS),
    specialty: validateQuoteAnswers(record.specialty, SPECIALTY_FIELDS),
  };
  if (result.owners.reduce((total, owner) => total + Number(owner.ownership || 0), 0) > 100) {
    throw new WorkspaceError('Total owner percentages cannot exceed 100%.', 400);
  }
  for (const [first, second] of [['residential', 'commercial'], ['remodel', 'new_construction']] as const) {
    if (Number(result.trade[first] || 0) + Number(result.trade[second] || 0) > 100) {
      throw new WorkspaceError('Work percentages within a split cannot exceed 100%.', 400);
    }
  }
  for (const contact of result.contacts) {
    if (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) throw new WorkspaceError('Enter a valid secondary contact email.', 400);
  }
  for (const row of [...result.drivers, ...result.payroll, ...result.officers]) {
    const key = 'license_state' in row ? 'license_state' : 'state';
    if (row[key]) {
      row[key] = row[key].toUpperCase();
      if (!(US_STATES as readonly string[]).includes(row[key])) throw new WorkspaceError('Enter a valid two-letter state for drivers, WC payroll and officers.', 400);
    }
  }
  return result;
}

export function commercialQuoteSections(details: CommercialQuoteDetails): IntakeSection[] {
  const result: IntakeSection[] = [];
  const add = (title: string, answers: QuoteAnswers, fields: readonly QuoteField[]): void => {
    const values = quoteAnswerFields(answers, fields);
    if (values.length) result.push({ title, fields: values });
  };
  const list = (title: string, rows: QuoteAnswers[], fields: readonly QuoteField[]): void =>
    rows.forEach((row, index) => add(`${title} ${index + 1}`, row, fields));
  list('Principal / owner', details.owners, OWNER_FIELDS); add('Work and subcontracting', details.trade, TRADE_FIELDS);
  add('Commercial auto', details.fleet, FLEET_FIELDS); list('Commercial driver', details.drivers, COMMERCIAL_DRIVER_FIELDS);
  list('Business location', details.locations, LOCATION_FIELDS); add('Workers compensation', details.wc, WC_FIELDS);
  list('WC payroll', details.payroll, WC_PAYROLL_FIELDS); list('WC officer', details.officers, WC_OFFICER_FIELDS);
  add('Prior insurance and losses', details.prior, PRIOR_FIELDS); list('Loss history', details.losses, LOSS_FIELDS);
  add('Requested endorsements', details.endorsements, ENDORSEMENT_FIELDS); list('Secondary contact', details.contacts, CONTACT_FIELDS);
  add('Specialty exposure', details.specialty, SPECIALTY_FIELDS);
  return result;
}

export function commercialQuoteMissing(intake: CommercialIntake): string[] {
  const missing: string[] = [];
  const details = intake.commercial_quote_details ?? emptyCommercialQuoteDetails();
  const need = (condition: unknown, label: string): void => { if (!condition) missing.push(label); };
  need(intake.coverages.length, 'Coverage selection');
  need(details.owners.some((owner) => owner.name && owner.ownership), 'Principal / ownership percentages');
  need(intake.current.carrier, 'Current carrier / prior insurance');
  need(details.prior.loss_runs, 'Loss runs availability');
  need(details.prior.cancellation, 'Prior cancellation / non-renewal');
  if (intake.coverages.includes('commercial_auto')) {
    need(details.fleet.vehicle_count, 'Commercial vehicle count'); need(details.fleet.radius_miles, 'Operating radius');
    need(details.fleet.hired_auto && details.fleet.non_owned_auto, 'Hired / non-owned auto exposures');
    need(details.drivers.some((driver) => driver.name), 'Commercial driver schedule'); need(intake.vehicles.length, 'Vehicle schedule');
    details.drivers.forEach((driver, index) => {
      need(driver.name, `Commercial driver ${index + 1}: name`); need(driver.license_state, `Commercial driver ${index + 1}: license state`);
      need(driver.license_class, `Commercial driver ${index + 1}: license class / CDL`);
    });
  }
  if (intake.coverages.includes('wc')) {
    need(details.payroll.length, 'WC payroll by state and class'); need(details.wc.experience_mod, 'WC experience modification factor');
    details.payroll.forEach((row, index) => need(row.state && row.class_code && row.payroll, `WC payroll ${index + 1}: state, class and payroll`));
    need(details.officers.length, 'WC officer inclusion / exclusion');
    details.officers.forEach((row, index) => need(row.name && row.state && row.status, `WC officer ${index + 1}: name, state and status`));
  }
  if (intake.coverages.some((coverage) => coverage === 'property' || coverage === 'bop')) {
    need(details.locations.length, 'Commercial property location schedule');
    details.locations.forEach((location, index) => {
      need(location.address, `Location ${index + 1}: address`); need(location.construction, `Location ${index + 1}: construction`);
      need(location.square_feet, `Location ${index + 1}: square footage`); need(location.year_built, `Location ${index + 1}: year built`);
      need(location.building_limit || location.bpp_limit, `Location ${index + 1}: building / BPP limits`);
    });
  }
  if (intake.coverages.some((coverage) => coverage === 'gl' || coverage === 'bonds')) {
    need(details.trade.subcontracted, 'Subcontracted work percentage');
    need(details.endorsements.additional_insured && details.endorsements.waiver && details.endorsements.primary_noncontributory, 'COI / endorsement requests');
  }
  return missing;
}
