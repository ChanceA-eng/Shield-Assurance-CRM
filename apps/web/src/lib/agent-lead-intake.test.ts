import { describe, expect, it } from 'vitest';
import {
  findExistingMatches,
  formatIntakePhone,
  prepareLead,
  readIntakeSections,
  validateAgentIntake,
  validateAccountIntakeDetails,
  type AgentIntake,
} from './agent-lead-intake';
import { validateAsset } from './workspace-validation';
import { EMPTY_APPLICANT } from './applicant-details';
import { emptyPersonalQuoteDetails, personalQuoteMissing } from './personal-quote-intake';
import { commercialQuoteMissing, emptyCommercialQuoteDetails } from './commercial-quote-intake';

const contact = {
  first_name: ' Maria ', last_name: 'Lopez', phone: '(602) 555-0142', email: 'Maria@Example.com',
  preferred_contact: '', street: '12 W Main St', city: 'Mesa', state: 'az', zip: '85201',
};

const personal = {
  kind: 'personal',
  source: 'referral',
  contact,
  dob: '1985-04-02',
  marital_status: 'Married',
  occupation: 'Nurse',
  coverages: ['auto', 'home'],
  current: { carrier: 'GEICO', expiration: '2026-12-01', premium: '$1,840' },
  prior_limits: '100/300/100',
  umbrella_limit: '',
  drivers: [{ name: 'Maria Lopez', dob: '1985-04-02', relationship: 'Self', license_state: 'AZ' }],
  vehicles: [{ year: '2021', make: 'Toyota', model: 'RAV4', vin: '', use: 'Commute', ownership: 'Financed', vehicle_type: '' }],
  properties: [{ address: '12 W Main St, Mesa, AZ 85201', use: 'Primary home', year_built: '1998', roof: 'Tile', construction: 'Frame', has_pool: 'yes', dog_breed: '' }],
  notes: 'Wants quotes before renewal.',
};

const commercial = {
  kind: 'commercial',
  source: 'cold_outreach',
  contact: { ...contact, title: 'Owner' },
  business: {
    legal_name: 'Desert Peak Roofing LLC', dba: 'Desert Peak', entity_type: 'LLC', fein: '861234567', years_in_business: '6',
    website: 'desertpeak.com', industry_group: 'construction', business_type: 'Roofing contractor', naics: '238160',
    description: 'Residential re-roofs', employees: '8', annual_revenue: '1,200,000', annual_payroll: '400000',
  },
  coverages: ['gl', 'wc', 'property'],
  current: { carrier: '', expiration: '', premium: '' },
  industry_answers: { performs_roofing: 'yes', max_height_feet: '30' },
  vehicles: [{ year: '2020', make: 'Ford', model: 'F-250', vin: '', use: 'Business', ownership: 'Owned', vehicle_type: 'Pickup' }],
  notes: '',
};

function valid(value: unknown): AgentIntake {
  const result = validateAgentIntake(value);
  if (typeof result === 'string') throw new Error(result);
  return result;
}

describe('validateAgentIntake', () => {
  it('retains optional commercial submission details in intake answers, sections and vehicle assets', () => {
    const commercial_quote_details = { ...emptyCommercialQuoteDetails(),
      owners: [{ name: 'Example Owner', ownership: '50' }],
      trade: { residential: '60', commercial: '40', subcontracted: '20', subcontractor_coi: 'Yes', hot_work: 'No' },
      fleet: { vehicle_count: '3', radius_miles: '75', hired_auto: 'Yes', non_owned_auto: 'No' },
      drivers: [{ name: 'Example Driver', license_state: 'AZ', license_class: 'A', cdl: 'Yes', mvr: 'Reviewed' }],
      locations: [{ address: '456 Example Blvd, Mesa, AZ 85201', construction: 'Masonry', square_feet: '5000',
        year_built: '2000', building_limit: '500000', bpp_limit: '100000', sprinklers: 'Yes' }],
      wc: { experience_mod: '0.95', out_of_state: 'Yes' },
      payroll: [{ state: 'AZ', class_code: '5183', payroll: '200000' }],
      officers: [{ name: 'Example Owner', state: 'AZ', status: 'Included' }],
      prior: { loss_runs: 'Yes', cancellation: 'No', gl_limits: '1M / 2M' },
      losses: [{ year: '2025', claim_count: '1', paid: '2500', reserve: '1000' }],
      endorsements: { additional_insured: 'Yes', waiver: 'Yes', primary_noncontributory: 'No' },
      contacts: [{ name: 'Example AP', role: 'Accounts payable', email: 'ap@example.com' }],
      specialty: { mfa: 'Yes', liquor_receipts: '5' },
    };
    const intake = valid({ ...commercial, commercial_quote_details,
      vehicles: [{ ...commercial.vehicles[0], quote_details: { gvw: '18000', garaging_zip: '85201' } }] });
    const prepared = prepareLead(intake, 'QA');
    expect(prepared.lead.form_payload.agent_intake.answers).toMatchObject({ commercial_quote_details });
    expect(prepared.lead.form_payload.agent_intake.sections).toContainEqual(expect.objectContaining({
      title: 'Business location 1', fields: expect.arrayContaining([{ label: 'Business personal property limit ($)', value: '100000' }]),
    }));
    expect(prepared.assets.find((asset) => asset.asset_type === 'vehicle')?.details.notes).toContain('Gross vehicle weight (lbs): 18000');
    for (const asset of prepared.assets) expect(validateAsset({ ...asset, source: 'client_reported' })).not.toBeTypeOf('string');
    expect(prepared.lead).not.toHaveProperty('sms_consent');
  });
  it('keeps commercial exposure details optional and validates percentages, state codes and garaging ZIPs', () => {
    const intake = valid({ ...commercial, commercial_quote_details: emptyCommercialQuoteDetails() });
    if (intake.kind !== 'commercial') throw new Error('Expected commercial intake');
    expect(commercialQuoteMissing(intake)).toContain('WC payroll by state and class');
    expect(validateAgentIntake({ ...commercial, commercial_quote_details: { owners: [{ ownership: '75' }, { ownership: '30' }] } })).toMatch(/cannot exceed 100%/);
    expect(validateAgentIntake({ ...commercial, commercial_quote_details: { trade: { residential: '90', commercial: '20' } } })).toMatch(/cannot exceed 100%/);
    expect(validateAgentIntake({ ...commercial, commercial_quote_details: { payroll: [{ state: 'XX' }] } })).toMatch(/valid two-letter state/);
    expect(validateAgentIntake({ ...commercial, vehicles: [{ ...commercial.vehicles[0], quote_details: { garaging_zip: '999' } }] })).toMatch(/valid garaging ZIP/);
    expect(validateAgentIntake({ ...commercial, commercial_quote_details: { contacts: [{ email: 'not-an-email' }] } })).toMatch(/valid secondary contact email/);
  });
  it.each(['street', 'city', 'state', 'zip'])('allows missing %s for a fast lead, but requires it before saving an account', (key) => {
    expect(validateAgentIntake({ ...personal, contact: { ...contact, [key]: '' } })).not.toBeTypeOf('string');
    expect(validateAgentIntake({ ...commercial, contact: { ...commercial.contact, [key]: '' } })).not.toBeTypeOf('string');
    expect(validateAgentIntake({ ...personal, contact: { ...contact, [key]: '' } }, true)).toMatch(/required/);
    expect(validateAgentIntake({ ...commercial, contact: { ...commercial.contact, [key]: '' } }, true)).toMatch(/required/);
  });
  it('preserves optional quote details in answers, summaries and relevant assets', () => {
    const quote_details = { ...emptyPersonalQuoteDetails(), household_reviewed: 'Yes',
      household: [{ name: 'Other Applicant', dob: '1990-01-01', role: 'Co-applicant', driver_status: 'Not licensed' }],
      claims_status: 'Yes', claims: [{ date: '2025-01-01', description: 'Unpaid wind claim', amount: '0', status: 'Closed - unpaid' }],
      insurance: { mailing_address: '456 Mailing Road', lapse: 'No', um_uim: '100/300', comprehensive: '$500' },
      permissions: { sms: 'Yes', mvr: 'No', evidence: 'Signed form QA-1' } };
    const intake = valid({ ...personal, quote_details,
      vehicles: [{ ...personal.vehicles[0], quote_details: { annual_mileage: '12000', garaging_address: '789 Garage Road', lienholder: 'Example Lender' } }],
      properties: [{ ...personal.properties[0], quote_details: { roof_year: '2020', square_feet: '1800', trampoline: 'No', mortgagee: 'Example Mortgage' } }],
    });
    const prepared = prepareLead(intake, 'QA');
    expect(prepared.lead.form_payload.agent_intake.answers).toMatchObject({ quote_details });
    expect(prepared.assets.find((asset) => asset.asset_type === 'vehicle')?.details).toMatchObject({ address: '789 Garage Road', notes: expect.stringContaining('Annual mileage: 12000') });
    expect(prepared.assets.find((asset) => asset.asset_type === 'property')?.details.notes).toContain('Roof replacement year: 2020');
    expect(prepared.lead.form_payload.agent_intake.sections).toContainEqual(expect.objectContaining({ title: 'Agent-recorded permission evidence' }));
    for (const asset of prepared.assets) expect(validateAsset({ ...asset, source: 'client_reported' })).not.toBeTypeOf('string');
    expect(prepared.lead).not.toHaveProperty('sms_consent');
  });
  it('rejects invalid quote facts and affirmative permission claims without evidence', () => {
    expect(validateAgentIntake({ ...personal, quote_details: { permissions: { sms: 'Yes' } } })).toMatch(/evidence/);
    expect(validateAgentIntake({ ...personal, quote_details: { claims_status: 'No', claims: [{ description: 'Wind' }] } })).toMatch(/history answer/);
    expect(validateAgentIntake({ ...personal, quote_details: { claims: [{ date: '2025-02-30' }] } })).toMatch(/valid/);
    expect(validateAgentIntake({ ...personal, quote_details: { household: Array.from({ length: 31 }, () => ({})) } })).toMatch(/30/);
    expect(validateAgentIntake({ ...personal, vehicles: [{ ...personal.vehicles[0], quote_details: { annual_mileage: '-1' } }] })).toMatch(/non-negative/);
    expect(validateAgentIntake({ ...personal, properties: [{ ...personal.properties[0], quote_details: { roof_year: '2999' } }] })).toMatch(/future/);
  });
  it('treats unknown and explicit No differently and identifies incomplete affirmative histories', () => {
    const intake = valid({ ...personal, quote_details: emptyPersonalQuoteDetails() });
    if (intake.kind !== 'personal') throw new Error('Expected personal intake.');
    expect(personalQuoteMissing(intake)).toContain('Claims history (last 5 years)');
    intake.quote_details = { ...emptyPersonalQuoteDetails(), claims_status: 'No', violations_status: 'Yes' };
    const missing = personalQuoteMissing(intake);
    expect(missing).not.toContain('Claims history (last 5 years)');
    expect(missing).toContain('Accident / violation details');
    expect(missing).toContain('Vehicle 1: annual mileage');
    expect(missing).toContain('Driver 1: license number');
  });
  it('formats partial, pasted and invalid-length phone numbers without losing digits', () => {
    expect(formatIntakePhone('520')).toBe('(520');
    expect(formatIntakePhone('5205550199')).toBe('(520) 555-0199');
    expect(formatIntakePhone('+1 (520) 555-0199')).toBe('(520) 555-0199');
    expect(formatIntakePhone('52055501999')).toBe('(520) 555-01999');
  });
  it('preserves grouped and custom occupations, license fields and legacy optional history', () => {
    const additional_details = { ...EMPTY_APPLICANT, occupation: 'Registered Nurses', occupation_code: '29-1141.00',
      employer: 'Synthetic Hospital', employment_status: 'Employed', years_employed: '2', years_at_address: '1', months_at_address: '3',
      previous_addresses: [{ address: '789 Previous Road', from: '2021-01-01', to: '2024-01-01' }],
      requested_effective: '2027-01-01', requested_expiration: '2028-01-01' };
    const intake = valid({ ...personal, additional_details, drivers: [{ ...personal.drivers[0], license_number: 'QA1234',
      license_issued: '2020-04-02', license_expires: '2028-04-02', license_status: 'Valid', license_class: 'D', years_licensed: '20' }] });
    const prepared = prepareLead(intake, 'QA');
    expect(prepared.lead.form_payload.agent_intake.answers.additional_details).toEqual({ ...additional_details, occupation_industry: '29' });
    expect(prepared.assets.find((asset) => asset.asset_type === 'driver')?.details).toMatchObject({
      license_number: 'QA1234', license_expires: '2028-04-02', dob: '1985-04-02',
    });
    expect(prepared.assets.find((asset) => asset.asset_type === 'driver')?.details.notes).toBeUndefined();
    expect(readIntakeSections(prepared.lead.form_payload)?.sections).toContainEqual(expect.objectContaining({
      title: 'Previous address 1', fields: expect.arrayContaining([{ label: 'Address', value: '789 Previous Road' }]),
    }));
    expect(valid({ ...personal, additional_details: { ...EMPTY_APPLICANT, occupation: 'Specialized craftworker' } }).additional_details?.occupation).toBe('Specialized craftworker');
  });

  it('keeps individual driver addresses and histories separate in answers, summaries and inventory', () => {
    const drivers = [
      { ...personal.drivers[0], address: '123 Current Road', years_at_address: '1', months_at_address: '2', residence_status: 'Own',
        previous_addresses: [{ address: '789 Previous Road', from: '2021-01-01', to: '2024-01-01', years_at_address: '3', months_at_address: '0' }] },
      { name: 'Other driver', address: '456 Different Road', years_at_address: '5' },
    ];
    const prepared = prepareLead(valid({ ...personal, drivers }), 'QA');
    expect(prepared.lead.form_payload.agent_intake.answers).toMatchObject({ drivers });
    const driverAssets = prepared.assets.filter((asset) => asset.asset_type === 'driver');
    expect(driverAssets[0].details).toMatchObject({ address: '123 Current Road', years_at_address: '1' });
    expect(driverAssets[1].details).toMatchObject({ address: '456 Different Road', years_at_address: '5' });
    expect(validateAsset({ ...driverAssets[0], source: 'client_reported' })).not.toBeTypeOf('string');
    expect(prepared.lead.form_payload.agent_intake.sections.find((section) => section.title.startsWith('Driver 1'))?.fields).toContainEqual({ label: 'Previous address 1 years', value: '3' });
    expect(validateAgentIntake({ ...personal, drivers: [{ ...drivers[0], months_at_address: '12' }] })).toMatch(/0 to 11/);
    expect(validateAgentIntake({ ...personal, drivers: [{ ...drivers[0], previous_addresses: [{ from: '2024-01-01', to: '2023-01-01' }] }] })).toMatch(/must not precede/);
  });

  it('infers industries for older occupation records but rejects cross-industry selections', () => {
    expect(valid({ ...personal, additional_details: { occupation: 'Registered Nurses', occupation_code: '29-1141.00' } }).additional_details?.occupation_industry).toBe('29');
    expect(validateAgentIntake({ ...personal, additional_details: { occupation: 'Registered Nurses', occupation_code: '29-1141.00', occupation_industry: '47' } })).toMatch(/selected industry/);
  });

  it('rejects forged occupations, impossible dates and reversed optional date ranges', () => {
    expect(validateAgentIntake({ ...personal, additional_details: { occupation: 'Forged', occupation_code: '29-1141.00' } })).toMatch(/occupation/);
    expect(validateAgentIntake({ ...personal, additional_details: { requested_effective: '2027-02-30' } })).toMatch(/valid/);
    expect(validateAgentIntake({ ...personal, additional_details: { months_at_address: '12' } })).toMatch(/0 to 11/);
    expect(validateAgentIntake({ ...personal, additional_details: { requested_effective: '2028-01-01', requested_expiration: '2027-01-01' } })).toMatch(/after/);
    expect(validateAgentIntake({ ...personal, additional_details: { previous_addresses: [{ address: 'Old', from: '2024-01-01', to: '2023-01-01' }] } })).toMatch(/must not precede/);
    expect(validateAgentIntake({ ...personal, drivers: [{ ...personal.drivers[0], license_issued: '2024-01-01', license_expires: '2023-01-01' }] })).toMatch(/must not be before/);
  });

  it('computes account summaries server-side without adding new required applicant fields', () => {
    const details = validateAccountIntakeDetails({ applicant: { years_at_address: '1' }, sections: [{ title: 'Injected', fields: [] }] });
    expect(details.applicant.previous_addresses).toEqual([]);
    expect(details.sections).toEqual([{ title: 'Address history', fields: [{ label: 'Years at current address', value: '1' }] }]);
    expect(() => validateAccountIntakeDetails({ drivers: [{ name: '' }] })).toThrow(/name is required/);
    expect(() => validateAccountIntakeDetails('not an object')).toThrow(/must be an object/);
  });
  it('normalizes a personal intake', () => {
    const intake = valid(personal);
    expect(intake.contact.first_name).toBe('Maria');
    expect(intake.contact.email).toBe('maria@example.com');
    expect(intake.contact.state).toBe('AZ');
    expect(intake.current.premium).toBe('1840');
  });

  it('rejects missing names, bad phone, bad VIN, and unknown coverages', () => {
    expect(validateAgentIntake({ ...personal, contact: { ...contact, last_name: '' } })).toBe('Last name is required.');
    expect(validateAgentIntake({ ...personal, contact: { ...contact, phone: '555' } })).toBe('Enter a 10-digit phone number.');
    expect(validateAgentIntake({ ...personal, vehicles: [{ ...personal.vehicles[0], vin: 'BAD' }] })).toMatch(/VIN/);
    expect(validateAgentIntake({ ...personal, coverages: ['flood_zone_x'] })).toBe('Choose valid coverages.');
    expect(prepareLead(valid({ ...personal, coverages: [] }), 'QA').lead.primary_coverage).toBeNull();
    expect(validateAgentIntake({ ...personal, source: 'billboard' })).toBe('Choose a valid lead source.');
  });

  it('only accepts questions that belong to the chosen industry', () => {
    expect(validateAgentIntake({ ...commercial, industry_answers: { dot_number: '123' } })).toMatch(/not a question for this industry/);
    expect(validateAgentIntake({ ...commercial, business: { ...commercial.business, industry_group: '__proto__' } })).toBe('Choose a valid industry.');
    expect(validateAgentIntake({ ...commercial, business: { ...commercial.business, fein: '12' } })).toBe('FEIN must be 9 digits.');
  });
});

describe('prepareLead', () => {
  it('builds a personal lead with drivers, vehicles, and homes as valid assets', () => {
    const prepared = prepareLead(valid(personal), 'agent@shield.test', new Date('2026-05-01T16:00:00Z'));
    expect(prepared.lead).toMatchObject({
      full_name: 'Maria Lopez', line_of_business: 'personal', primary_coverage: 'Auto', industry: null, business: null,
      address: '12 W Main St, Mesa, AZ 85201', status: 'new',
    });
    expect(prepared.warm).toBe(true);
    expect(prepared.note).toBe('Wants quotes before renewal.');
    expect(prepared.assets.map((asset) => asset.asset_type).sort()).toEqual(['driver', 'property', 'vehicle']);
    for (const asset of prepared.assets) expect(validateAsset({ ...asset, source: 'client_reported' })).not.toBeTypeOf('string');
    expect(prepared.lead.form_payload.agent_intake.captured_by).toBe('agent@shield.test');
  });

  it('keeps the specific business type separate from commercial lines', () => {
    const prepared = prepareLead(valid(commercial), 'agent@shield.test');
    expect(prepared.lead).toMatchObject({
      full_name: 'Maria Lopez',
      business: 'Desert Peak Roofing LLC (DBA Desert Peak)',
      industry: 'Roofing contractor',
      category: 'Construction & trades',
      line_of_business: 'commercial',
      website: 'https://desertpeak.com',
    });
    expect(prepared.warm).toBe(false);
    expect(prepared.lead.form_payload.business_name).toBe('Desert Peak Roofing LLC');
    expect(prepared.assets.map((asset) => asset.asset_type)).toEqual(['vehicle', 'property']);
    for (const asset of prepared.assets) expect(validateAsset({ ...asset, source: 'client_reported' })).not.toBeTypeOf('string');
  });

  it('round-trips readable sections for the lead profile', () => {
    const prepared = prepareLead(valid(commercial), 'agent@shield.test');
    const read = readIntakeSections(prepared.lead.form_payload as unknown as Record<string, unknown>);
    expect(read?.kind).toBe('commercial');
    const fields = read?.sections.flatMap((section) => section.fields.map((field) => `${field.label}=${field.value}`)) ?? [];
    expect(fields).toContain('Business type=Roofing contractor');
    expect(fields.some((field) => field.startsWith('Performs any roofing work?=Yes'))).toBe(true);
    expect(readIntakeSections({ metadata: {} })).toBeNull();
  });
});

describe('findExistingMatches', () => {
  const base = { business: null, address: null, state: null, zip: null, status: null, line_of_business: null };
  const rows = [
    { ...base, type: 'lead' as const, id: 'l1', full_name: 'Phone Only', email: null, phone: '+1 602-555-0142' },
    { ...base, type: 'account' as const, id: 'a1', full_name: 'Email Only', email: 'MARIA@example.com', phone: null },
    { ...base, type: 'lead' as const, id: 'l2', full_name: 'Both', email: 'maria@example.com', phone: '6025550142' },
    { ...base, type: 'lead' as const, id: 'l3', full_name: 'Nobody', email: 'x@y.com', phone: '4805550000' },
  ];

  it('ranks matches on both email and phone first, then accounts', () => {
    expect(findExistingMatches(rows, 'maria@example.com', '(602) 555-0142').map((row) => row.id)).toEqual(['l2', 'a1', 'l1']);
  });

  it('ignores partial phone numbers and empty input', () => {
    expect(findExistingMatches(rows, '', '555')).toEqual([]);
  });
});
