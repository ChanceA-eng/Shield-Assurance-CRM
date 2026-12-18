import type { WorkspaceLead } from '../src/app/leads/LeadWorkspace';
import type { IntelligenceDossier } from '@crm/shared';

export const profileSamples: Array<{ label: string; lead: WorkspaceLead; findings: boolean }> = [
  { label: 'Website - home & auto', findings: false, lead: {
    id: '10000000-0000-4000-8000-000000000001', full_name: 'Jordan Ellis', status: 'new',
    phone: '6025550142', email: 'jordan@example.invalid', address: '120 Example Avenue, Phoenix, AZ 85001',
    line_of_business: 'Personal', source: 'Website', created_at: '2026-12-17T17:30:00Z',
    form_payload: { metadata: { personalReview: { coverage: 'both' }, assets: { auto: { year: '2022', make: 'Toyota', model: 'Camry' }, home: { address: '120 Example Avenue, Phoenix, AZ' } } },
      intake_route: 'personal', _request: { user_agent: 'Sample browser' } },
  } },
  { label: 'Imported - commercial', findings: true, lead: {
    id: '10000000-0000-4000-8000-000000000002', full_name: 'Desert Bloom Landscaping', status: 'contacted',
    phone: '6025550168', email: 'office@example.invalid', address: '240 Example Road, Mesa, AZ 85201',
    line_of_business: 'Commercial', source: 'Imported', created_at: '2026-12-16T18:00:00Z',
    form_payload: { profile: { kind: 'commercial', company: { industry: 'Landscaping services', employees: '8', website: 'https://example.invalid' },
      dot: { units: '3', drivers: '4' }, osha: { safety_violations: '1' },
      renewals: [{ type: 'Workers comp', date: '2027-03-01', carrier: 'Example carrier' }],
      pension: { carrier: 'Sample pension provider', participants: '8' },
      benefits: { carrier: 'Sample benefits provider' } },
      import: { file_name: 'sample-businesses.csv', observed_at: '2026-12-16T18:00:00Z' } },
  } },
  { label: 'Imported - personal auto', findings: false, lead: {
    id: '10000000-0000-4000-8000-000000000003', full_name: 'Alex Morgan', status: 'quoted',
    email: 'alex@example.invalid', phone: '6025550181', line_of_business: 'Personal Auto', source: 'Imported',
    created_at: '2026-12-15T16:00:00Z', form_payload: { profile: { kind: 'personal_auto',
      vehicles: [{ year: '2021', make: 'Honda', model: 'Civic', ownership: 'Financed' }],
      coverage: 'Full coverage', current_carrier: 'Example carrier', demographics: { homeowner: 'Y' } } },
  } },
  { label: 'Generic - no business context', findings: false, lead: {
    id: '10000000-0000-4000-8000-000000000004', full_name: 'Taylor Reed', status: 'new',
    email: 'taylor@example.invalid', source: 'Imported', line_of_business: 'General', created_at: '2026-12-17T16:00:00Z',
    form_payload: { profile: { kind: 'generic', extras: { 'Preferred contact': 'Email' } } },
  } },
  { label: 'Commercial - no findings yet', findings: false, lead: {
    id: '10000000-0000-4000-8000-000000000005', full_name: 'Sunrise Bakery', status: 'new',
    line_of_business: 'Business', source: 'Phone Call', created_at: '2026-12-17T16:00:00Z',
    email: 'bakery@example.invalid', form_payload: { business_name: 'Sunrise Bakery' },
  } },
];

export function sampleDossier(id: string): IntelligenceDossier {
  const sample = profileSamples.find((item) => item.lead.id === id);
  const findings = { business_identity: '', decision_maker: '', buying_process: '', stated_priorities: '',
      required_lines: '', renewal_line: '', renewal_date: '', next_step: '', ...(sample?.findings ? {
      business_identity: 'Desert Bloom Landscaping - Mesa location',
      required_lines: 'General liability and commercial auto',
      next_step: 'Review vehicle schedule with the owner on Friday',
    } : {}) };
  const confirmation = sample?.findings ? { id: 'sample-confirmation', scope_key: `lead:${id}`, version: 1,
    actor_id: 'sample-agent', observed_at: '2026-12-17T17:00:00Z', source_as_of: '2026-12-17',
    reference: 'Sample conversation with the business owner', findings } : null;
  return {
    record_name: sample?.lead.full_name ?? 'Sample lead', scope_key: `lead:${id}`, version: confirmation ? 1 : 0, findings,
    current_confirmation: confirmation, confirmations: confirmation ? [confirmation] : [],
    observations: [], observations_total: 0, history_total: confirmation ? 1 : 0, page: 0,
  };
}
