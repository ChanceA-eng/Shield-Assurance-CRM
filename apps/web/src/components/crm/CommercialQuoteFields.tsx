'use client';

import { COMMERCIAL_DRIVER_FIELDS, CONTACT_FIELDS, ENDORSEMENT_FIELDS, FLEET_FIELDS, LOCATION_FIELDS, LOSS_FIELDS, OWNER_FIELDS,
  PRIOR_FIELDS, SPECIALTY_FIELDS, TRADE_FIELDS, WC_FIELDS, WC_OFFICER_FIELDS, WC_PAYROLL_FIELDS,
  type CommercialQuoteDetails } from '../../lib/commercial-quote-intake';
import type { QuoteAnswers, QuoteField } from '../../lib/personal-quote-intake';
import { QuoteDetailFields } from './PersonalQuoteFields';

function Group({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return <details className="rounded border border-cui-border">
    <summary className="cursor-pointer bg-cui-light px-3 py-2 text-xs font-bold uppercase text-cui-text">{title}</summary>
    <div className="grid gap-3 p-3 sm:grid-cols-2">{children}</div>
  </details>;
}
function Rows({ title, fields, rows, onChange }: { title: string; fields: readonly QuoteField[]; rows: QuoteAnswers[]; onChange: (rows: QuoteAnswers[]) => void }): JSX.Element {
  return <div className="space-y-3 sm:col-span-2">
    {rows.map((row, index) => <fieldset key={index} aria-label={`${title} ${index + 1}`} className="grid gap-3 rounded border border-cui-border p-3 sm:grid-cols-2">
      <legend className="px-1 text-xs font-semibold">{title} {index + 1}</legend>
      <QuoteDetailFields fields={fields} value={row} prefix={`${title} ${index + 1} `}
        onChange={(next) => onChange(rows.map((item, position) => position === index ? next : item))} />
      <button type="button" className="text-left text-xs font-semibold text-cui-danger"
        onClick={() => onChange(rows.filter((_, position) => position !== index))}>Remove {title.toLowerCase()} {index + 1}</button>
    </fieldset>)}
    <button type="button" disabled={rows.length >= 30} className="text-xs font-semibold text-cui-primary"
      onClick={() => onChange([...rows, {}])}>+ Add {title.toLowerCase()}</button>
  </div>;
}
export default function CommercialQuoteFields({ value, coverages, showTrade, onChange }: {
  value: CommercialQuoteDetails; coverages: string[]; showTrade: boolean; onChange: (value: CommercialQuoteDetails) => void;
}): JSX.Element {
  const has = (...items: string[]): boolean => items.some((item) => coverages.includes(item));
  return <div className="space-y-3">
    <Group title="Ownership & contacts (optional)">
      <Rows title="Principal" fields={OWNER_FIELDS} rows={value.owners} onChange={(owners) => onChange({ ...value, owners })} />
      <Rows title="Secondary contact" fields={CONTACT_FIELDS} rows={value.contacts} onChange={(contacts) => onChange({ ...value, contacts })} />
    </Group>
    {showTrade || has('gl', 'bonds') || Object.keys(value.trade).length || Object.keys(value.endorsements).length ? <Group title="Work, subcontracting & COI requests (optional)">
      <QuoteDetailFields fields={TRADE_FIELDS} value={value.trade} onChange={(trade) => onChange({ ...value, trade })} />
      <QuoteDetailFields fields={ENDORSEMENT_FIELDS} value={value.endorsements} onChange={(endorsements) => onChange({ ...value, endorsements })} />
    </Group> : null}
    {has('commercial_auto') || Object.keys(value.fleet).length || value.drivers.length ? <Group title="Commercial auto & drivers (optional)">
      <QuoteDetailFields fields={FLEET_FIELDS} value={value.fleet} onChange={(fleet) => onChange({ ...value, fleet })} />
      <Rows title="Commercial driver" fields={COMMERCIAL_DRIVER_FIELDS} rows={value.drivers} onChange={(drivers) => onChange({ ...value, drivers })} />
    </Group> : null}
    {has('property', 'bop') || value.locations.length ? <Group title="Commercial property locations (optional)">
      <Rows title="Location" fields={LOCATION_FIELDS} rows={value.locations} onChange={(locations) => onChange({ ...value, locations })} />
    </Group> : null}
    {has('wc') || Object.keys(value.wc).length || value.payroll.length || value.officers.length ? <Group title="Workers' compensation (optional)">
      <QuoteDetailFields fields={WC_FIELDS} value={value.wc} onChange={(wc) => onChange({ ...value, wc })} />
      <Rows title="WC payroll" fields={WC_PAYROLL_FIELDS} rows={value.payroll} onChange={(payroll) => onChange({ ...value, payroll })} />
      <Rows title="WC officer" fields={WC_OFFICER_FIELDS} rows={value.officers} onChange={(officers) => onChange({ ...value, officers })} />
    </Group> : null}
    <Group title="Prior insurance & losses (optional)">
      <QuoteDetailFields fields={PRIOR_FIELDS} value={value.prior} onChange={(prior) => onChange({ ...value, prior })} />
      <Rows title="Loss year" fields={LOSS_FIELDS} rows={value.losses} onChange={(losses) => onChange({ ...value, losses })} />
    </Group>
    {has('cyber', 'liquor') || Object.keys(value.specialty).length ? <Group title="Cyber & liquor exposures (optional)">
      <QuoteDetailFields fields={SPECIALTY_FIELDS.filter((field) => field.key === 'liquor_receipts' ? has('liquor') || value.specialty[field.key]
        : has('cyber') || value.specialty[field.key])} value={value.specialty} onChange={(specialty) => onChange({ ...value, specialty })} />
    </Group> : null}
  </div>;
}
