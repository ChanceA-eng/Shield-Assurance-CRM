'use client';

import { AUTO_LIMIT_FIELDS, CLAIM_FIELDS, DISCOUNT_FIELDS, HOME_LIMIT_FIELDS, HOUSEHOLD_FIELDS, INSURANCE_QUOTE_FIELDS,
  PERMISSION_FIELDS, VIOLATION_FIELDS, YES_NO, type PersonalQuoteDetails, type QuoteAnswers, type QuoteField } from '../../lib/personal-quote-intake';

export function QuoteDetailFields({ fields, value, onChange, prefix = '' }: {
  fields: readonly QuoteField[]; value: QuoteAnswers; onChange: (value: QuoteAnswers) => void; prefix?: string;
}): JSX.Element {
  return <>{fields.map((field) => <label key={field.key} className="block text-xs font-semibold text-cui-muted">
    {prefix}{field.label}
    {field.options ? <select aria-label={`${prefix}${field.label}`} className="crm-input mt-1" value={value[field.key] ?? ''}
      onChange={(event) => onChange({ ...value, [field.key]: event.target.value })}>
      <option value="">Not recorded</option>{field.options.map((option) => <option key={option}>{option}</option>)}
    </select> : <input aria-label={`${prefix}${field.label}`} className="crm-input mt-1" value={value[field.key] ?? ''} maxLength={500}
      type={field.type === 'year' ? 'number' : field.type ?? 'text'} min={field.type === 'year' ? 1700 : field.type === 'number' ? 0 : undefined}
      max={field.type === 'year' ? new Date().getFullYear() : field.type === 'number' ? field.max : field.past ? new Date().toISOString().slice(0, 10) : undefined}
      step={field.type === 'number' ? '0.01' : undefined}
      onChange={(event) => onChange({ ...value, [field.key]: event.target.value })} />}
  </label>)}</>;
}
function Group({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return <details className="rounded border border-cui-border">
    <summary className="cursor-pointer bg-cui-light px-3 py-2 text-xs font-bold uppercase text-cui-text">{title}</summary>
    <div className="grid gap-3 p-3 sm:grid-cols-2">{children}</div>
  </details>;
}
function Rows({ title, fields, rows, onChange }: { title: string; fields: readonly QuoteField[]; rows: QuoteAnswers[]; onChange: (rows: QuoteAnswers[]) => void }): JSX.Element {
  return <div className="space-y-3 sm:col-span-2">
    {rows.map((row, i) => <fieldset key={i} aria-label={`${title} ${i + 1}`} className="grid gap-3 rounded border border-cui-border p-3 sm:grid-cols-2">
      <legend className="px-1 text-xs font-semibold">{title} {i + 1}</legend>
      <QuoteDetailFields fields={fields} value={row} prefix={`${title} ${i + 1} `}
        onChange={(value) => onChange(rows.map((item, index) => index === i ? value : item))} />
      <button type="button" className="text-left text-xs font-semibold text-cui-danger"
        onClick={() => onChange(rows.filter((_, index) => index !== i))}>Remove {title.toLowerCase()} {i + 1}</button>
    </fieldset>)}
    <button type="button" disabled={rows.length >= 30} className="text-xs font-semibold text-cui-primary"
      onClick={() => onChange([...rows, {}])}>+ Add {title.toLowerCase()}</button>
  </div>;
}
export default function PersonalQuoteFields({ value, onChange, auto, property }: {
  value: PersonalQuoteDetails; onChange: (value: PersonalQuoteDetails) => void; auto: boolean; property: boolean;
}): JSX.Element {
  const statusFields: readonly QuoteField[] = [{ key: 'household_reviewed', label: 'Household / co-applicants reviewed', options: YES_NO }];
  return <div className="space-y-3">
    <Group title="Household & co-applicants (optional)">
      <QuoteDetailFields fields={statusFields} value={{ household_reviewed: value.household_reviewed }}
        onChange={(next) => onChange({ ...value, household_reviewed: next.household_reviewed })} />
      <Rows title="Household member" fields={HOUSEHOLD_FIELDS} rows={value.household} onChange={(household) => onChange({ ...value, household })} />
    </Group>
    <Group title="Prior insurance, limits & deductibles (optional)">
      <QuoteDetailFields fields={[...INSURANCE_QUOTE_FIELDS, ...(auto ? AUTO_LIMIT_FIELDS : []), ...(property ? HOME_LIMIT_FIELDS : [])]}
        value={value.insurance} onChange={(insurance) => onChange({ ...value, insurance })} />
    </Group>
    <Group title="Claims & driving history (optional)">
      <QuoteDetailFields fields={[{ key: 'claims_status', label: 'Any claims in last 5 years (paid or unpaid)?', options: YES_NO }]}
        value={{ claims_status: value.claims_status }} onChange={(next) => onChange({ ...value, claims_status: next.claims_status })} />
      {value.claims_status === 'Yes' || value.claims.length ? <Rows title="Claim" fields={CLAIM_FIELDS} rows={value.claims}
        onChange={(claims) => onChange({ ...value, claims })} /> : null}
      {auto || value.violations.length ? <>
        <QuoteDetailFields fields={[{ key: 'violations_status', label: 'Any accidents / violations in last 5 years?', options: YES_NO }]}
          value={{ violations_status: value.violations_status }} onChange={(next) => onChange({ ...value, violations_status: next.violations_status })} />
        {value.violations_status === 'Yes' || value.violations.length ? <Rows title="Driving incident" fields={VIOLATION_FIELDS} rows={value.violations}
          onChange={(violations) => onChange({ ...value, violations })} /> : null}
      </> : null}
    </Group>
    <Group title="Potential discounts (optional)">
      <QuoteDetailFields fields={DISCOUNT_FIELDS} value={value.discounts} onChange={(discounts) => onChange({ ...value, discounts })} />
    </Group>
    <Group title="Permission evidence (optional)">
      <p className="text-xs text-cui-muted sm:col-span-2">Record only permissions explicitly confirmed by the applicant. This does not request reports or change marketing permissions.</p>
      <QuoteDetailFields fields={PERMISSION_FIELDS} value={value.permissions} onChange={(permissions) => onChange({ ...value, permissions })} />
    </Group>
  </div>;
}
