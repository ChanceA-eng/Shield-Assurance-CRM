import { COMMERCIAL_COVERAGES, PERSONAL_COVERAGES, PRIOR_LIMITS, US_STATES, formatIntakePhone,
  type AgentIntake, type ContactInput, type CurrentInsuranceInput, type DriverInput, type IntakeKind, type PropertyInput, type VehicleInput } from './agent-lead-intake';
import { EMPTY_DRIVER } from './applicant-details';
import { emptyPersonalQuoteDetails } from './personal-quote-intake';
import { reviewPolicySuggestions, type IntakeSuggestion, type LocalIntakeDocument } from './policy-document-intake';

type Change =
  | { target: 'contact'; key: keyof ContactInput; value: string }
  | { target: 'current'; key: keyof CurrentInsuranceInput; value: string }
  | { target: 'insurance'; key: string; value: string }
  | { target: 'prior_limits'; key: 'prior_limits'; value: string }
  | { target: 'coverage'; key: string; value: string }
  | { target: 'vehicle'; key: string; value: VehicleInput }
  | { target: 'driver'; key: string; value: DriverInput }
  | { target: 'property'; key: string; value: PropertyInput };

export interface LeadDocumentSuggestion {
  id: string;
  group: string;
  label: string;
  display: string;
  change: Change;
  source: IntakeSuggestion;
}

const normalized = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const fullAddress = (value: string): Pick<ContactInput, 'street' | 'city' | 'state' | 'zip'> | null => {
  const found = value.match(/^(\d[^,]+),\s*([a-z .'-]+),?\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/i);
  if (!found || !(US_STATES as readonly string[]).includes(found[3].toUpperCase())) return null;
  return { street: found[1].trim(), city: found[2].trim(), state: found[3].toUpperCase(), zip: found[4] };
};
const coverageNames: Record<string, { kind: IntakeKind; value: string }> = {
  auto: { kind: 'personal', value: 'auto' }, 'personal auto': { kind: 'personal', value: 'auto' },
  homeowners: { kind: 'personal', value: 'home' }, homeowner: { kind: 'personal', value: 'home' },
  renters: { kind: 'personal', value: 'renters' }, condominium: { kind: 'personal', value: 'condo' },
  landlord: { kind: 'personal', value: 'landlord' },
  'general liability': { kind: 'commercial', value: 'gl' }, 'commercial general liability': { kind: 'commercial', value: 'gl' },
  'business auto': { kind: 'commercial', value: 'commercial_auto' }, 'commercial auto': { kind: 'commercial', value: 'commercial_auto' },
  businessowners: { kind: 'commercial', value: 'bop' }, 'business owners': { kind: 'commercial', value: 'bop' },
  'commercial property': { kind: 'commercial', value: 'property' },
  'workers compensation': { kind: 'commercial', value: 'wc' },
};

export function leadDocumentSuggestions(document: LocalIntakeDocument, kind: IntakeKind): LeadDocumentSuggestion[] {
  const result: LeadDocumentSuggestion[] = [];
  const add = (change: Change, label: string, source: IntakeSuggestion, display?: string): void => {
    const id = `${change.target}.${change.key}:${JSON.stringify(change.value)}`;
    if (!result.some((item) => item.id === id)) result.push({
      id, group: `${change.target}.${change.key}`, change, label, source,
      display: display ?? (typeof change.value === 'string' ? change.value : ''),
    });
  };
  for (const source of document.suggestions) {
    const { field, value } = source;
    if (field === 'carrier' && value.length <= 100) add({ target: 'current', key: 'carrier', value }, 'Current carrier', source);
    if (field === 'policy_number' && value.length <= 80) add({ target: 'current', key: 'policy_number', value }, 'Current policy number', source);
    if (field === 'effective_date') add({ target: 'current', key: 'effective', value }, 'Current policy effective date', source);
    if (field === 'expiration_date') add({ target: 'current', key: 'expiration', value }, 'Current policy expiration', source);
    if (field === 'premium') {
      const priority = Math.max(...document.suggestions.filter((item) => item.field === 'premium').map((item) => item.priority ?? 0));
      if ((source.priority ?? 0) === priority) add({ target: 'current', key: 'premium', value }, 'Current policy premium (not annualized)', source);
    }
    if (field === 'phone' && /^(?:1)?\d{10}$/.test(value.replace(/\D/g, ''))) {
      add({ target: 'contact', key: 'phone', value: formatIntakePhone(value) }, 'Phone', source);
    }
    if (field === 'email') add({ target: 'contact', key: 'email', value }, 'Email', source);
    // Joint/business names and ambiguous street/city boundaries require manual entry.
    if (field === 'full_name' && kind === 'personal' && /^[a-z'-]{1,60}\s+[a-z'-]{1,60}$/i.test(value)
      && !/\b(?:LLC|Inc|Corp|Trust|Company|Agency|Family|Holdings)\b/i.test(value)) {
      const [first, last] = value.split(/\s+/);
      add({ target: 'contact', key: 'first_name', value: first }, 'First name', source);
      add({ target: 'contact', key: 'last_name', value: last }, 'Last name', source);
    }
    if (field === 'address') {
      const address = fullAddress(value);
      if (address && address.street.length <= 200 && address.city.length <= 100) for (const key of ['street', 'city', 'state', 'zip'] as const) {
        add({ target: 'contact', key, value: address[key] },
          `${{ street: kind === 'personal' ? 'Home street address' : 'Business street address', city: 'Contact city', state: 'Contact state', zip: 'Contact ZIP' }[key]} (from document mailing address)`, source);
      }
      if (kind === 'personal' && value.length <= 500) add({ target: 'insurance', key: 'mailing_address', value }, 'Mailing address (if different)', source);
    }
    if (field === 'line_of_business') {
      const coverage = coverageNames[value.toLowerCase().replace(/'/g, '')];
      if (coverage?.kind === kind) {
        const label = (kind === 'personal' ? PERSONAL_COVERAGES : COMMERCIAL_COVERAGES).find((item) => item.value === coverage.value)?.label;
        if (label) add({ target: 'coverage', key: coverage.value, value: coverage.value }, 'Add requested coverage', source, label);
      }
    }
    if (field === 'vehicles') {
      for (const line of value.split('\n')) {
        const vin = line.match(/\b[A-HJ-NPR-Z0-9]{17}\b/i)?.[0].toUpperCase() ?? '';
        const columns = line.replace(/^\d+[.)]\s+/, '').split(/\s{2,}|\s*\|\s*/);
        const explicit = (columns.length === 3 && !vin || columns.length === 4 && columns[3].toUpperCase() === vin)
          && /^(?:19|20)\d{2}$/.test(columns[0]);
        const year = explicit && Number(columns[0]) <= new Date().getUTCFullYear() + 2 ? columns[0] : '';
        if (!vin && !year) continue;
        const vehicle: VehicleInput = { year, make: explicit ? columns[1].trim() : '', model: explicit ? columns[2].trim() : '',
          vin, use: '', ownership: '', vehicle_type: '' };
        if (vehicle.make.length > 60 || vehicle.model.length > 60) continue;
        add({ target: 'vehicle', key: vin || normalized(`${year}${vehicle.make}${vehicle.model}`), value: vehicle }, 'Add vehicle', source,
          [vehicle.year, vehicle.make, vehicle.model, vin].filter(Boolean).join(' '));
      }
    }
    if (field === 'drivers' && kind === 'personal') {
      for (const name of value.split('\n')) {
        if (!/^[a-z][a-z .'-]{1,118}[a-z]$/i.test(name) || /\b(?:unknown|excluded|license|birth|driver|name)\b/i.test(name)) continue;
        add({ target: 'driver', key: normalized(name), value: { ...EMPTY_DRIVER, previous_addresses: [], name } }, 'Add driver', source, name);
      }
    }
    if (field === 'properties' && kind === 'personal') {
      for (const line of value.split('\n')) {
        const address = line.replace(/^(?:(?:property|premises) address|(?:insured )?location(?: \d+)?)\s*:\s*/i, '').trim();
        if (!fullAddress(address)) continue;
        add({ target: 'property', key: normalized(address), value: { address, use: '', year_built: '', roof: '', construction: '', has_pool: '', dog_breed: '' } },
          'Add property', source, address);
      }
    }
    if (kind === 'personal' && (field === 'coverage_limits' || field === 'deductibles')) {
      const labels: Array<[string, string, RegExp]> = field === 'coverage_limits' ? [
        ['um_uim', 'Current UM / UIM limits', /^(?:uninsured\/underinsured motorists?|UM\s*\/\s*UIM)(?: limits?)?\s*[:|]\s*(.+)$/i],
        ['dwelling', 'Current dwelling limit', /^dwelling(?: limit)?\s*[:|]\s*(.+)$/i],
        ['liability', 'Current property liability limit', /^personal liability(?: limit)?\s*[:|]\s*(.+)$/i],
      ] : [
        ['comprehensive', 'Current comprehensive deductible', /^comprehensive(?: deductible)?\s*[:|]\s*(.+)$/i],
        ['collision', 'Current collision deductible', /^collision(?: deductible)?\s*[:|]\s*(.+)$/i],
        ['all_peril', 'Current all-peril deductible', /^all[- ]peril(?:s)?(?: deductible)?\s*[:|]\s*(.+)$/i],
        ['wind_hail', 'Current wind / hail deductible', /^wind\s*[/&-]\s*hail(?: deductible)?\s*[:|]\s*(.+)$/i],
      ];
      for (const line of value.split('\n')) for (const [key, label, pattern] of labels) {
        const amount = line.match(pattern)?.[1].trim();
        if (amount && amount.length <= 500 && !/[|]/.test(amount)) add({ target: 'insurance', key, value: amount }, label, source);
      }
    }
  }
  const reviewed = reviewPolicySuggestions([document]);
  for (const [field, key, label] of [
    ['coverage_limits', 'coverage_limits', 'Current coverage schedule'],
    ['deductibles', 'deductibles', 'Current deductible schedule'],
  ] as const) {
    const value = reviewed[field];
    const source = document.suggestions.find((item) => item.field === field);
    if (value && value.length <= 12000 && source) add({ target: 'current', key, value }, label, source);
  }
  if (kind === 'personal') {
    const limits = document.suggestions.filter((item) => item.field === 'coverage_limits');
    const bodily = limits.flatMap((source) => source.value.split('\n').flatMap((line) => {
      const match = line.match(/^bodily injury(?: liability)?\s*[:|]\s*\$?([\d,]+)\s*\/\s*\$?([\d,]+)$/i);
      return match ? [{ source, amounts: [Number(match[1].replace(/,/g, '')), Number(match[2].replace(/,/g, ''))] }] : [];
    }));
    const damage = limits.flatMap((source) => source.value.split('\n').flatMap((line) => {
      const match = line.match(/^property damage(?: liability)?\s*[:|]\s*\$?([\d,]+)$/i);
      return match ? [{ source, amount: Number(match[1].replace(/,/g, '')) }] : [];
    }));
    if (bodily.length === 1 && damage.length === 1) {
      const amounts = [...bodily[0].amounts, damage[0].amount];
      const value = amounts.map((amount) => amount / 1000).join('/');
      if (amounts.every((amount) => amount >= 1000) && (PRIOR_LIMITS as readonly string[]).includes(value)) {
        add({ target: 'prior_limits', key: 'prior_limits', value }, 'Current auto liability limits', {
          ...bodily[0].source,
          excerpt: `${bodily[0].source.excerpt}\nPage ${damage[0].source.page}: ${damage[0].source.excerpt}`,
        });
      }
    }
  }
  return result;
}

export function existingLeadDocumentValue(draft: AgentIntake, { change }: LeadDocumentSuggestion): string {
  switch (change.target) {
    case 'contact': return draft.contact[change.key];
    case 'current': return draft.current[change.key] ?? '';
    case 'insurance': return draft.kind === 'personal' ? draft.quote_details?.insurance[change.key] ?? '' : '';
    case 'prior_limits': return draft.kind === 'personal' ? draft.prior_limits : '';
    case 'coverage': return draft.coverages.includes(change.value) ? 'Already selected' : '';
    case 'vehicle': return draft.vehicles.some((row) => row.vin && change.value.vin ? normalized(row.vin) === normalized(change.value.vin)
      : row.year && row.make && row.model && normalized(`${row.year}${row.make}${row.model}`) === normalized(`${change.value.year}${change.value.make}${change.value.model}`))
      ? 'Already present; kept unchanged' : '';
    case 'driver': return draft.kind === 'personal' && draft.drivers.some((row) => normalized(row.name) === normalized(change.value.name))
      ? 'Already present; kept unchanged' : '';
    case 'property': return draft.kind === 'personal' && draft.properties.some((row) => normalized(row.address) === normalized(change.value.address))
      ? 'Already present; kept unchanged' : '';
  }
}

export function applyLeadDocumentSuggestions(draft: AgentIntake, approved: LeadDocumentSuggestion[]): AgentIntake {
  const next = structuredClone(draft);
  const groups = new Set<string>();
  for (const proposal of approved) {
    if (groups.has(proposal.group)) throw new Error(`Choose only one value for ${proposal.label.toLowerCase()}.`);
    groups.add(proposal.group);
    const { change } = proposal;
    switch (change.target) {
      case 'contact': next.contact[change.key] = change.value; break;
      case 'current': next.current[change.key] = change.value; break;
      case 'insurance':
        if (next.kind === 'personal') {
          next.quote_details ??= emptyPersonalQuoteDetails();
          next.quote_details.insurance[change.key] = change.value;
        }
        break;
      case 'prior_limits': if (next.kind === 'personal') next.prior_limits = change.value; break;
      case 'coverage': if (!next.coverages.includes(change.value)) next.coverages.push(change.value); break;
      case 'vehicle': if (!existingLeadDocumentValue(next, proposal)) next.vehicles.push(change.value); break;
      case 'driver': if (next.kind === 'personal' && !existingLeadDocumentValue(next, proposal)) next.drivers.push(change.value); break;
      case 'property': if (next.kind === 'personal' && !existingLeadDocumentValue(next, proposal)) next.properties.push(change.value); break;
    }
  }
  return next;
}
