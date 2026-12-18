import { describe, expect, it } from 'vitest';
import { applyLeadDocumentSuggestions, existingLeadDocumentValue, leadDocumentSuggestions } from './lead-document-suggestions';
import { prepareLead, validateAgentIntake, type PersonalIntake } from './agent-lead-intake';
import { suggestPolicyFields, type LocalIntakeDocument } from './policy-document-intake';
import { emptyPersonalQuoteDetails } from './personal-quote-intake';
import { EMPTY_APPLICANT } from './applicant-details';

const draft = (): PersonalIntake => ({
  kind: 'personal', source: 'Phone Call',
  contact: { first_name: 'Manual', last_name: 'Caller', phone: '(520) 555-0198', email: '', preferred_contact: '',
    street: '123 Manual St', city: 'Tucson', state: 'AZ', zip: '85701' },
  current: { carrier: 'State Farm', premium: '', expiration: '' },
  dob: '', marital_status: '', occupation: '', prior_limits: '', umbrella_limit: '',
  coverages: [], drivers: [], vehicles: [], properties: [], notes: 'Keep my notes',
  additional_details: { ...EMPTY_APPLICANT, previous_addresses: [], requested_effective: '2027-08-01' },
  quote_details: emptyPersonalQuoteDetails(),
});
const source = (text: string): LocalIntakeDocument => {
  const pages = [{ page: 1, method: 'text' as const, confidence: null, text }];
  return { id: 'synthetic', file: new File([text], 'synthetic.pdf', { type: 'application/pdf' }), pages, ...suggestPolicyFields(pages) };
};
const document = source([
  'PERSONAL AUTO DECLARATIONS', 'Named Insured: Alex Rivera', 'Carrier: Example Mutual',
  'Mailing Address: 456 Source Road, Mesa, AZ 85201', 'Policy Number: AUTO-123',
  'Effective Date: 01/01/2027', 'Expiration Date: 07/01/2027',
  'Premium: $100', 'Total Term Premium: $1,200.50',
  'COVERAGE LIMITS', 'Uninsured/Underinsured Motorist: $100,000 / $300,000',
  'DEDUCTIBLES', 'Comprehensive: $500', 'Collision: $1,000',
  'VEHICLE SCHEDULE', 'YEAR  MAKE  MODEL  VIN', '2023  Land Rover  Range Rover  SALGS2RU0LA000001',
  'DRIVER SCHEDULE', 'Alex Rivera',
  'PROPERTY SCHEDULE', 'Property Address: 789 Risk Road, Mesa, AZ 85201',
].join('\n'));

describe('lead document suggestions', () => {
  it('only applies approved replacements and keeps policy dates, premiums and consent separate', () => {
    const original = draft();
    const proposals = leadDocumentSuggestions(document, 'personal');
    expect(proposals.some((item) => item.change.target === 'contact' && item.change.key === 'street')).toBe(true);
    expect(proposals.filter((item) => item.change.target === 'current' && item.change.key === 'premium').map((item) => item.display)).toEqual(['1200.50']);
    const approved = proposals.filter((item) => item.change.target === 'current');
    const carrier = approved.find((item) => item.change.target === 'current' && item.change.key === 'carrier')!;
    expect(existingLeadDocumentValue(original, carrier)).toBe('State Farm');
    const next = applyLeadDocumentSuggestions(original, approved);
    expect(next.contact).toEqual(original.contact);
    expect(next.notes).toBe(original.notes);
    expect(next.coverages).toEqual([]);
    expect(next.current).toMatchObject({ carrier: 'Example Mutual', premium: '1200.50', effective: '2027-01-01', expiration: '2027-07-01', policy_number: 'AUTO-123' });
    expect(next.additional_details?.requested_effective).toBe('2027-08-01');
    expect(next.kind === 'personal' && next.quote_details?.permissions).toEqual({});
    expect(original.current.carrier).toBe('State Farm');
    const validated = validateAgentIntake(next);
    expect(validated).not.toBeTypeOf('string');
    if (typeof validated === 'string') throw new Error(validated);
    const prepared = prepareLead(validated, 'QA reviewer');
    expect(prepared.lead.form_payload.agent_intake.answers.current).toMatchObject(next.current);
    expect(prepared.lead.form_payload.agent_intake.sections).toContainEqual(expect.objectContaining({
      fields: expect.arrayContaining([{ label: 'Current policy effective date', value: '2027-01-01' }]),
    }));
  });
  it('adds identified assets and granular deductibles without guessing unknown rating details or duplicating assets', () => {
    const proposals = leadDocumentSuggestions(document, 'personal');
    const next = applyLeadDocumentSuggestions(draft(), proposals);
    expect(next.vehicles).toMatchObject([{ year: '2023', make: 'Land Rover', model: 'Range Rover', vin: 'SALGS2RU0LA000001', use: '', ownership: '' }]);
    if (next.kind !== 'personal') throw new Error('Expected personal intake');
    expect(next.drivers).toMatchObject([{ name: 'Alex Rivera', dob: '', license_number: '' }]);
    expect(next.properties).toMatchObject([{ address: '789 Risk Road, Mesa, AZ 85201', roof: '', year_built: '' }]);
    expect(next.quote_details?.insurance).toMatchObject({ comprehensive: '$500', collision: '$1,000', um_uim: '$100,000 / $300,000' });
    const again = applyLeadDocumentSuggestions(next, proposals);
    expect(again.vehicles).toHaveLength(1);
    expect(again.kind === 'personal' && again.drivers).toHaveLength(1);
    expect(again.kind === 'personal' && again.properties).toHaveLength(1);
    const secondVehicle = source('VEHICLE SCHEDULE\n2023  Land Rover  Range Rover  SALGS2RU0LA000002');
    const withTwo = applyLeadDocumentSuggestions(next, leadDocumentSuggestions(secondVehicle, 'personal'));
    expect(withTwo.vehicles.map((row) => row.vin)).toEqual(['SALGS2RU0LA000001', 'SALGS2RU0LA000002']);
  });
  it('leaves conflicting core values for explicit choice and refuses to apply both', () => {
    const conflict = source('Carrier: First Mutual\nCarrier: Second Mutual\nPremium: $100\nPremium: $200');
    const proposals = leadDocumentSuggestions(conflict, 'personal');
    const premiums = proposals.filter((item) => item.change.target === 'current' && item.change.key === 'premium');
    expect(premiums.map((item) => item.display)).toEqual(['100', '200']);
    expect(() => applyLeadDocumentSuggestions(draft(), premiums)).toThrow('Choose only one');
    expect(applyLeadDocumentSuggestions(draft(), [premiums[1]]).current.premium).toBe('200');
  });
  it('keeps ambiguous identities and addresses manual, and does not infer a line of business or vehicle make', () => {
    const ambiguous = source('BUSINESS AUTO DECLARATIONS\nNamed Insured: Alex and Sam Rivera\nMailing Address: 123 Main Road Mesa AZ 85201\nVEHICLE SCHEDULE\n2023 Land Rover Range Rover SALGS2RU0LA000001');
    const proposals = leadDocumentSuggestions(ambiguous, 'personal');
    expect(proposals.some((item) => item.change.target === 'coverage' || item.change.target === 'contact')).toBe(false);
    expect(proposals.find((item) => item.change.target === 'vehicle')?.change.value).toMatchObject({ make: '', model: '', vin: 'SALGS2RU0LA000001' });
    expect(leadDocumentSuggestions(ambiguous, 'commercial').some((item) => item.change.target === 'coverage')).toBe(true);
    const withoutVin = source('VEHICLE SCHEDULE\n2021  Toyota  Camry');
    expect(leadDocumentSuggestions(withoutVin, 'personal').find((item) => item.change.target === 'vehicle')?.change.value)
      .toMatchObject({ year: '2021', make: 'Toyota', model: 'Camry', vin: '' });
  });
  it('validates new policy fields without making them required or accepting invalid dates and oversize schedules', () => {
    expect(validateAgentIntake(draft())).not.toBeTypeOf('string');
    expect(validateAgentIntake({ ...draft(), current: { effective: '2027-02-30' } })).toMatch(/valid date/);
    expect(validateAgentIntake({ ...draft(), current: { effective: '2027-07-02', expiration: '2027-07-01' } })).toMatch(/must not precede/);
    expect(validateAgentIntake({ ...draft(), current: { coverage_limits: 'a'.repeat(12001) } })).toMatch(/too long/);
  });
  it('maps unambiguous dollar-denominated BI/PD limits, but not conflicting limits or unexplained units', () => {
    const limits = (bodily: string, extra = '') => source(`COVERAGE LIMITS\nBodily Injury Liability: ${bodily}\nProperty Damage Liability: $100,000\n${extra}`);
    const proposals = leadDocumentSuggestions(limits('$100,000 / $300,000'), 'personal').filter((item) => item.change.target === 'prior_limits');
    expect(proposals.map((item) => item.display)).toEqual(['100/300/100']);
    const next = applyLeadDocumentSuggestions(draft(), proposals);
    expect(next.kind === 'personal' && next.prior_limits).toBe('100/300/100');
    expect(leadDocumentSuggestions(limits('100 / 300'), 'personal').some((item) => item.change.target === 'prior_limits')).toBe(false);
    expect(leadDocumentSuggestions(limits('$100,000 / $300,000', 'Bodily Injury Liability: $250,000 / $500,000'), 'personal')
      .some((item) => item.change.target === 'prior_limits')).toBe(false);
  });
});
