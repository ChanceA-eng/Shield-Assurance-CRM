'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { Route } from 'next';
import Link from 'next/link';
import CommercialScript from './scripts/CommercialScript';
import PersonalScript from './scripts/PersonalScript';
import VehicleDetailsFields from '../../components/crm/VehicleDetailsFields';
import ApplicantDetailsFields from '../../components/crm/ApplicantDetailsFields';
import DriverIntakeFields from '../../components/crm/DriverIntakeFields';
import PolicyDocumentIntake, { type ReviewedIntakeFields } from '../../components/crm/PolicyDocumentIntake';
import IntakeAddressField from '../../components/crm/IntakeAddressField';
import ResearchSearchSelect from '../../components/crm/ResearchSearchSelect';
import ComboboxAutocomplete from '../../components/ui/ComboboxAutocomplete';
import { useCarrierPortals } from '../../lib/carrier-portal-client';
import PersonalQuoteFields, { QuoteDetailFields } from '../../components/crm/PersonalQuoteFields';
import FileDropZone from '../../components/ui/FileDropZone';
import LeadIntakeDocumentReview from '../../components/crm/LeadIntakeDocumentReview';
import CommercialQuoteFields from '../../components/crm/CommercialQuoteFields';
import { commercialQuoteMissing, COMMERCIAL_VEHICLE_FIELDS, emptyCommercialQuoteDetails } from '../../lib/commercial-quote-intake';
import { validateIntakeFile } from '../../lib/policy-document-intake';
import { emptyPersonalQuoteDetails, personalQuoteMissing, PROPERTY_QUOTE_FIELDS, VEHICLE_QUOTE_FIELDS } from '../../lib/personal-quote-intake';
import { uploadAccountDocument, uploadLeadDocument } from '../../lib/account-document-client';
import { EMPTY_APPLICANT, EMPTY_DRIVER, type ApplicantDetails } from '../../lib/applicant-details';
import { preventImplicitIntakeSubmit } from '../../lib/intake-keyboard';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import {
  CARRIERS, COMMERCIAL_COVERAGES, COMMERCIAL_VEHICLE_TYPES, CONSTRUCTION_TYPES, CONTACT_METHODS, CONTACT_TITLES,
  ENTITY_TYPES, INDUSTRY_GROUPS, LEAD_SOURCES, OWNERSHIP, PERSONAL_COVERAGES, PRIOR_LIMITS, PROPERTY_USES, ROOF_TYPES,
  UMBRELLA_LIMITS, US_STATES, US_STATE_NAMES, VEHICLE_USES, formatIntakePhone, phoneDigits,
  type AgentIntake, type CurrentInsuranceInput, type DriverInput, type ExistingRecord, type IntakeKind, type PropertyInput, type VehicleInput,
} from '../../lib/agent-lead-intake';

interface NewLeadModalProps {
  onClose: () => void;
  onCreated: (leadId: string, warning?: string) => void;
  onAccountCreated?: (accountId: string) => void;
}

const EMPTY_CONTACT = { first_name: '', last_name: '', title: '', phone: '', email: '', preferred_contact: '', street: '', city: '', state: 'AZ', zip: '' };
const EMPTY_BUSINESS = {
  legal_name: '', dba: '', entity_type: '', fein: '', years_in_business: '', website: '', industry_group: '', business_type: '',
  naics: '', description: '', employees: '', annual_revenue: '', annual_payroll: '',
};
const EMPTY_VEHICLE: VehicleInput = { year: '', make: '', model: '', vin: '', use: '', ownership: '', vehicle_type: '' };
const PROPERTY_COVERAGES = new Set(['home', 'condo', 'landlord', 'renters']);
const ignoreScript = (): void => undefined;
const input = 'mt-1 w-full rounded border border-cui-border px-2.5 py-1.5 text-sm text-cui-text focus:border-cui-primary focus:outline-none';
const labelCls = 'block text-xs font-semibold text-cui-muted';

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }): JSX.Element {
  return (
    <section className="border-b border-cui-border/70 pb-4 last:border-b-0 last:pb-0">
      <div className="flex items-center justify-between pb-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-cui-text">{title}</h3>
        {action}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function TextField({ label, value, onChange, type = 'text', required, wide, placeholder, list }: {
  label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean; wide?: boolean; placeholder?: string; list?: string;
}): JSX.Element {
  return (
    <label className={`${labelCls} ${wide ? 'sm:col-span-2' : ''}`}>
      {label}{required ? <span className="text-cui-danger"> *</span> : null}
      <input type={type} className={input} value={value} required={required} placeholder={placeholder} list={list} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function SelectField({ label, value, onChange, options, required, placeholder = 'Select…' }: {
  label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<string | { value: string; label: string }>; required?: boolean; placeholder?: string;
}): JSX.Element {
  return (
    <label className={labelCls}>
      {label}{required ? <span className="text-cui-danger"> *</span> : null}
      <select className={input} value={value} required={required} onChange={(event) => onChange(event.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((option) => typeof option === 'string'
          ? <option key={option} value={option}>{option}</option>
          : <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

function CoveragePicker({ options, selected, onToggle }: { options: ReadonlyArray<{ value: string; label: string }>; selected: string[]; onToggle: (value: string) => void }): JSX.Element {
  return (
    <div className="flex flex-wrap gap-2 sm:col-span-2" role="group" aria-label="Coverages">
      {options.map((option) => {
        const active = selected.includes(option.value);
        return (
          <button key={option.value} type="button" aria-pressed={active} onClick={() => onToggle(option.value)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${active ? 'border-cui-primary bg-cui-primary text-white' : 'border-cui-border bg-white text-cui-muted hover:border-cui-primary'}`}>
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function RemoveButton({ onClick, label }: { onClick: () => void; label: string }): JSX.Element {
  return <button type="button" onClick={onClick} aria-label={label} className="text-xs font-semibold text-cui-danger hover:underline">Remove</button>;
}

function daysUntil(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const target = Date.parse(`${date}T00:00:00Z`);
  const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.round((target - today) / 86400000);
}

export default function NewLeadModal({ onClose, onCreated, onAccountCreated }: NewLeadModalProps): JSX.Element {
  const [kind, setKind] = useState<IntakeKind>('personal');
  const [source, setSource] = useState('Phone Call');
  const [contact, setContact] = useState(EMPTY_CONTACT);
  const [personal, setPersonal] = useState({ prior_limits: '', umbrella_limit: '' });
  const [details, setDetails] = useState<ApplicantDetails>({ ...EMPTY_APPLICANT, previous_addresses: [] });
  const [business, setBusiness] = useState(EMPTY_BUSINESS);
  const [coverages, setCoverages] = useState<string[]>([]);
  const [current, setCurrent] = useState<CurrentInsuranceInput>({ carrier: '', expiration: '', premium: '' });
  const [drivers, setDrivers] = useState<DriverInput[]>([]);
  const [vehicles, setVehicles] = useState<VehicleInput[]>([]);
  const [properties, setProperties] = useState<PropertyInput[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [quoteDetails, setQuoteDetails] = useState(emptyPersonalQuoteDetails);
  const [commercialQuoteDetails, setCommercialQuoteDetails] = useState(emptyCommercialQuoteDetails);
  const [showDocument, setShowDocument] = useState(false);
  const [declarationFile, setDeclarationFile] = useState<File | null>(null);
  const [submissionFiles, setSubmissionFiles] = useState<Array<{ id: string; file: File }>>([]);
  const uploadedFiles = useRef(new Set<string>());
  const [readingDocument, setReadingDocument] = useState(false);
  const [savedRecord, setSavedRecord] = useState<{ id: string; target: 'lead' | 'account'; warning?: string } | null>(null);
  const [followUpDays, setFollowUpDays] = useState('');
  const [showScript, setShowScript] = useState(false);
  const [showUnderwriting, setShowUnderwriting] = useState(false);
  const [matches, setMatches] = useState<ExistingRecord[]>([]);
  const [duplicateBlocked, setDuplicateBlocked] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [destination, setDestination] = useState<'lead' | 'account'>('lead');
  const carrierPortals = useCarrierPortals();
  const formScroll = useRef<HTMLDivElement>(null);

  const fullName = `${contact.first_name} ${contact.last_name}`.trim();
  const homeAddress = contact.street || contact.city || contact.zip
    ? [contact.street, [contact.city, [contact.state, contact.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ') : '';
  const group = business.industry_group ? INDUSTRY_GROUPS[business.industry_group] : undefined;
  const renewalDays = daysUntil(current.expiration);
  const stateOptions = US_STATES.map((code) => ({ value: code, label: `${US_STATE_NAMES[code]} (${code})` }));
  const appointedCarriers = carrierPortals?.platforms
    .filter((platform) => platform.active && (platform.category === 'carrier' || platform.category === 'mga'))
    .flatMap((platform) => [platform.name, ...platform.aliases]) ?? [];
  const carrierOptions = [...new Set([...appointedCarriers, ...CARRIERS, ...(current.carrier ? [current.carrier] : [])])]
    .map((name) => ({ value: name, label: name }));

  const applyReviewedDocument = (fields: ReviewedIntakeFields): void => {
    if (fields.full_name) {
      const [first, ...rest] = fields.full_name.trim().split(/\s+/);
      setContact((previous) => ({
        ...previous,
        first_name: previous.first_name || first || '',
        last_name: previous.last_name || rest.join(' '),
      }));
    }
    setContact((previous) => ({
      ...previous,
      street: fields.address ? fields.address : previous.street,
      phone: previous.phone || fields.phone || '',
      email: previous.email || fields.email || '',
    }));
    if (fields.carrier) setCurrent((previous) => ({ ...previous, carrier: fields.carrier || previous.carrier }));
    if (fields.expiration_date) setCurrent((previous) => ({ ...previous, expiration: fields.expiration_date || previous.expiration }));
    if (fields.premium) setCurrent((previous) => ({ ...previous, premium: fields.premium || previous.premium }));
  };

  const setContactField = (field: keyof typeof EMPTY_CONTACT, value: string): void => setContact((prev) => ({ ...prev, [field]: value }));
  const setBusinessField = (field: keyof typeof EMPTY_BUSINESS, value: string): void => setBusiness((prev) => ({ ...prev, [field]: value }));

  // Smart prefill: look for an existing lead/account as soon as a usable email or phone is entered.
  useEffect(() => {
    setDuplicateBlocked(false);
    setMatches([]);
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim()) ? contact.email.trim() : '';
    const phone = phoneDigits(contact.phone).length === 10 ? contact.phone : '';
    if (!email && !phone) {
      setMatches([]);
      setLookupError(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ email, phone });
      void fetch(`/api/leads/intake?${params.toString()}`, { cache: 'no-store', signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) throw new Error('Duplicate check unavailable. We will check again before saving.');
          return ((await res.json()) as { matches: ExistingRecord[] }).matches;
        })
        .then((found) => { if (!controller.signal.aborted) { setMatches(found); setLookupError(null); } })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted) setLookupError(failure instanceof Error ? failure.message : 'Duplicate check unavailable. We will check again before saving.');
        });
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [contact.email, contact.phone]);

  const applyPersonalDefaults = useCallback((selected: string[]): void => {
    if (selected.includes('auto')) {
      if (fullName) {
      setDrivers((prev) => (prev.length ? prev : [{ ...EMPTY_DRIVER, name: fullName, dob: details.dob, relationship: 'Self',
        license_state: contact.state, address: homeAddress, previous_addresses: [] }]));
      }
      setVehicles((prev) => (prev.length ? prev : [{ ...EMPTY_VEHICLE }]));
    }
    if (contact.street.trim() && selected.some((value) => PROPERTY_COVERAGES.has(value))) {
      setProperties((prev) => (prev.length ? prev : [{
        address: homeAddress, use: selected.includes('landlord') ? 'Rental' : 'Primary home', year_built: '', roof: '', construction: '', has_pool: '', dog_breed: '',
      }]));
    }
  }, [contact.state, contact.street, fullName, homeAddress, details.dob]);

  function toggleCoverage(value: string): void {
    const next = coverages.includes(value) ? coverages.filter((item) => item !== value) : [...coverages, value];
    setCoverages(next);
    if (kind === 'personal') applyPersonalDefaults(next);
    if (kind === 'commercial' && value === 'commercial_auto' && next.includes(value)) setVehicles((prev) => (prev.length ? prev : [{ ...EMPTY_VEHICLE }]));
  }

  function chooseKind(next: IntakeKind): void {
    if (next === kind) return;
    setKind(next);
    setCoverages([]);
    setVehicles([]);
    setDrivers([]);
    setProperties([]);
    setAnswers({});
  }

  function chooseIndustry(value: string): void {
    const nextGroup = INDUSTRY_GROUPS[value];
    setBusiness((prev) => ({ ...prev, industry_group: value, business_type: '', naics: '' }));
    setAnswers({});
    if (nextGroup && coverages.length === 0) {
      setCoverages([...nextGroup.suggestedCoverages]);
      if (nextGroup.suggestedCoverages.includes('commercial_auto')) setVehicles((prev) => (prev.length ? prev : [{ ...EMPTY_VEHICLE }]));
    }
  }

  function chooseBusinessType(value: string): void {
    const match = group?.businessTypes.find((type) => type.label.toLowerCase() === value.trim().toLowerCase());
    setBusiness((prev) => ({ ...prev, business_type: value, naics: match ? match.naics : prev.naics }));
  }

  function prefillFrom(record: ExistingRecord): void {
    const [first, ...rest] = record.full_name.trim().split(/\s+/);
    setContact((prev) => ({
      ...prev,
      first_name: prev.first_name || first || '',
      last_name: prev.last_name || rest.join(' '),
      email: prev.email || record.email || '',
      phone: formatIntakePhone(prev.phone || record.phone || ''),
      street: prev.street || record.address || '',
      state: record.state && (US_STATES as readonly string[]).includes(record.state) ? record.state : prev.state,
      zip: prev.zip || record.zip || '',
    }));
    if (record.business) setBusiness((prev) => ({ ...prev, legal_name: prev.legal_name || record.business || '' }));
  }

  function updateRow<T>(setter: React.Dispatch<React.SetStateAction<T[]>>, index: number, patch: Partial<T>): void {
    setter((prev) => prev.map((row, position) => (position === index ? { ...row, ...patch } : row)));
  }

  const payload = useMemo<AgentIntake>(() => {
    const enteredVehicles = vehicles.filter((vehicle) => Object.values(vehicle).some((value) =>
      typeof value === 'string' ? Boolean(value.trim()) : Object.values(value ?? {}).some((answer) => typeof answer === 'string' && answer.trim())));
    const base = { kind, source, contact, coverages, current, vehicles: enteredVehicles, notes, additional_details: details };
    return kind === 'personal'
      ? { ...base, kind: 'personal', ...personal, dob: details.dob, marital_status: details.marital_status, occupation: details.occupation, drivers, properties, quote_details: quoteDetails }
      : { ...base, kind: 'commercial', business, commercial_quote_details: commercialQuoteDetails,
        industry_answers: Object.fromEntries(Object.entries({
          ...answers, ...(group?.questions.some((question) => question.key === 'residential_percentage')
            ? { residential_percentage: commercialQuoteDetails.trade.residential ?? answers.residential_percentage ?? '' } : {}),
        }).filter(([, value]) => value)) };
  }, [answers, business, commercialQuoteDetails, contact, coverages, current, details, drivers, group, kind, notes, personal, properties, quoteDetails, source, vehicles]);
  const missingQuoteDetails = payload.kind === 'personal' ? personalQuoteMissing(payload) : commercialQuoteMissing(payload);
  const initialPayload = useRef(JSON.stringify({ payload, followUpDays }));
  const { markSaved, confirmDiscard } = useUnsavedChanges(Boolean(declarationFile) || submissionFiles.length > 0 || JSON.stringify({ payload, followUpDays }) !== initialPayload.current);

  async function submit(allowDuplicate: boolean, target: 'lead' | 'account' = destination): Promise<void> {
    if (isSaving || readingDocument) return;
    setDestination(target);
    setIsSaving(true);
    setError(null);
    try {
      let saved = savedRecord;
      if (!saved) {
        const res = await fetch('/api/leads/intake', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ intake: payload, allow_duplicate: allowDuplicate, destination: target, follow_up_days: followUpDays ? Number(followUpDays) : null }),
        });
        const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; warning?: string; matches?: ExistingRecord[] };
        if (res.status === 409 && body.matches) {
          setMatches(body.matches);
          setDuplicateBlocked(true);
          formScroll.current?.scrollTo({ top: 0 });
          return;
        }
        if (!res.ok || !body.id) {
          setError(body.message ?? `The ${target} could not be created.`);
          return;
        }
        saved = { id: body.id, target, warning: body.warning };
        setSavedRecord(saved);
      }
      const files = [...(declarationFile ? [{ id: 'declaration', file: declarationFile }] : []), ...submissionFiles];
      for (const item of files) {
        if (uploadedFiles.current.has(item.id)) continue;
        const uploaded = saved.target === 'lead' ? await uploadLeadDocument(saved.id, item.file) : await uploadAccountDocument(saved.id, item.file);
        if (!uploaded.ok) { setError(`The ${saved.target} is saved. ${item.file.name} was not attached: ${uploaded.message} Retry the upload; do not create another record.`); return; }
        uploadedFiles.current.add(item.id);
      }
      markSaved();
      if (saved.target === 'account' && onAccountCreated) onAccountCreated(saved.id);
      else onCreated(saved.id, saved.warning);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : `The ${target} could not be saved. Check your connection and try again.`);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !isSaving && confirmDiscard()) onClose(); }}>
      <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40" />
      <Dialog.Content onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { if (document.activeElement?.getAttribute('aria-expanded') === 'true') event.preventDefault(); }}
        className="fixed left-1/2 top-1/2 z-[90] flex max-h-[95dvh] w-[calc(100%_-_1.5rem)] max-w-6xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-cui-border bg-white shadow-xl">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-cui-border/60 px-5 py-3">
          <div>
            <Dialog.Title className="text-lg font-bold text-cui-text">New Lead</Dialog.Title>
            <Dialog.Description className="sr-only">Capture a new lead or account.</Dialog.Description>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded border border-cui-border p-0.5" role="tablist" aria-label="Line of business">
              {(['personal', 'commercial'] as const).map((value) => (
                <button key={value} type="button" role="tab" disabled={isSaving || Boolean(savedRecord)} aria-selected={kind === value} onClick={() => chooseKind(value)}
                  className={`rounded px-3 py-1.5 text-sm font-semibold ${kind === value ? 'bg-cui-primary text-white' : 'text-cui-muted hover:text-cui-text'}`}>
                  {value === 'personal' ? 'Personal lines' : 'Commercial lines'}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setShowScript((value) => !value)} className="rounded border border-cui-border px-3 py-1.5 text-xs font-semibold text-cui-muted hover:bg-cui-light">
              {showScript ? 'Hide call script' : 'Call script'}
            </button>
            <button type="button" disabled={isSaving} onClick={() => { if (confirmDiscard()) onClose(); }} className="rounded bg-cui-light px-3 py-1.5 text-xs font-semibold text-cui-muted hover:bg-cui-border">Close</button>
          </div>
        </div>

        <form onKeyDown={preventImplicitIntakeSubmit} onSubmit={(event) => event.preventDefault()} className="flex min-h-0 flex-1 flex-col">
          <div className={`flex min-h-0 flex-1 ${showScript ? 'flex-col lg:flex-row-reverse' : ''}`}>
          {showScript ? (
            <aside className="max-h-36 shrink-0 overflow-y-auto border-b border-cui-border/60 bg-cui-light p-4 lg:max-h-none lg:w-[340px] lg:border-b-0 lg:border-l">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-cui-muted">Live call script</h3>
              {kind === 'commercial' ? <CommercialScript onChange={ignoreScript} /> : <PersonalScript onChange={ignoreScript} />}
            </aside>
          ) : null}
          <div ref={formScroll} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <fieldset disabled={isSaving || Boolean(savedRecord)} className="min-w-0 space-y-4">
            {lookupError ? <p role="alert" className="text-sm text-cui-danger">{lookupError}</p> : null}
            {matches.length ? (
              <div className={`rounded border px-3 py-2 text-sm ${duplicateBlocked ? 'border-cui-danger/50 bg-rose-50' : 'border-amber-300 bg-amber-50'}`} role="status">
                <p className="font-semibold text-cui-text">
                  {duplicateBlocked ? 'This person is already in the CRM. Open the existing record, or create a separate lead anyway.' : 'Possible existing record — prefill from it or open it instead of creating a duplicate.'}
                </p>
                <ul className="mt-2 space-y-1.5">
                  {matches.map((record) => (
                    <li key={`${record.type}-${record.id}`} className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-white px-1.5 py-0.5 text-[11px] font-bold uppercase text-cui-muted">{record.type === 'account' ? 'Account' : 'Lead'}</span>
                      <span className="font-semibold">{record.full_name}</span>
                      {record.business ? <span className="text-cui-muted">· {record.business}</span> : null}
                      <span className="text-xs text-cui-muted">matched {record.match.join(' + ')}{record.status ? ` · ${record.status}` : ''}</span>
                      <button type="button" onClick={() => prefillFrom(record)} className="text-xs font-semibold text-cui-primary-strong">Use details</button>
                      <Link href={(record.type === 'account' ? `/clients/${record.id}` : `/leads?lead=${record.id}`) as Route}
                        className="text-xs font-semibold text-cui-primary-strong hover:text-cui-primary">Open record</Link>
                    </li>
                  ))}
                </ul>
                {duplicateBlocked ? (
                  <button type="button" disabled={isSaving || readingDocument} onClick={() => void submit(true)} className="mt-2 rounded border border-cui-danger px-3 py-1 text-xs font-semibold text-cui-danger hover:bg-white disabled:opacity-60">
                    Create a separate {destination} anyway
                  </button>
                ) : null}
              </div>
            ) : null}

            {kind === 'commercial' ? (
              <Section title="Business">
                <TextField label="Business legal name" value={business.legal_name} onChange={(value) => setBusinessField('legal_name', value)} required />
                <ResearchSearchSelect label="Industry" value={business.industry_group} onChange={chooseIndustry} required placeholder="Search industry"
                  options={Object.entries(INDUSTRY_GROUPS).map(([value, item]) => ({ value, label: item.label }))} />
                <TextField label="Business type" value={business.business_type} onChange={chooseBusinessType} required list="business-types"
                  placeholder={group?.businessTypes[0]?.label ?? 'e.g. Roofing contractor'} />
                <datalist id="business-types">
                  {group?.businessTypes.map((type) => <option key={type.label} value={type.label} />)}
                </datalist>
                <details className="sm:col-span-2"><summary className="cursor-pointer text-xs font-semibold text-cui-primary">More business details</summary>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <TextField label="DBA (if different)" value={business.dba} onChange={(value) => setBusinessField('dba', value)} />
                <TextField label="What the business does" value={business.description} onChange={(value) => setBusinessField('description', value)} wide />
                <TextField label="NAICS (auto-filled)" value={business.naics} onChange={(value) => setBusinessField('naics', value.replace(/\D/g, '').slice(0, 6))} />
                <SelectField label="Entity type" value={business.entity_type} onChange={(value) => setBusinessField('entity_type', value)} options={ENTITY_TYPES} />
                <TextField label="FEIN" value={business.fein} placeholder="12-3456789" onChange={(value) => setBusinessField('fein', value.replace(/[^\d-]/g, '').slice(0, 10))} />
                <TextField label="Years in business" value={business.years_in_business} type="number" onChange={(value) => setBusinessField('years_in_business', value)} />
                <TextField label="Employees" value={business.employees} type="number" onChange={(value) => setBusinessField('employees', value)} />
                <TextField label="Annual revenue ($)" value={business.annual_revenue} onChange={(value) => setBusinessField('annual_revenue', value)} />
                <TextField label="Annual payroll ($)" value={business.annual_payroll} onChange={(value) => setBusinessField('annual_payroll', value)} />
                <TextField label="Website" value={business.website} onChange={(value) => setBusinessField('website', value)} />
                </div></details>
              </Section>
            ) : null}

            <Section title={kind === 'commercial' ? 'Primary contact' : 'Applicant'}>
              <TextField label="First name" value={contact.first_name} onChange={(value) => setContactField('first_name', value)} required />
              <TextField label="Last name" value={contact.last_name} onChange={(value) => setContactField('last_name', value)} required />
              {kind === 'commercial' ? (
                <SelectField label="Title" value={contact.title} onChange={(value) => setContactField('title', value)} options={CONTACT_TITLES} />
              ) : null}
              <label className={labelCls}>Phone <span className="text-cui-danger">*</span>
                <input type="tel" inputMode="tel" autoComplete="tel" className={input} value={contact.phone} required
                  pattern="\(\d{3}\) \d{3}-\d{4}" title="Enter a 10-digit phone number."
                  placeholder="(520) 555-0199" onChange={(event) => {
                    const target = event.currentTarget, raw = target.value, cursor = target.selectionStart ?? raw.length;
                    const before = raw.slice(0, cursor).replace(/\D/g, '').length;
                    const formatted = formatIntakePhone(raw);
                    setContactField('phone', formatted);
                    if (cursor < raw.length) requestAnimationFrame(() => {
                      let position = 0, digits = 0;
                      while (position < formatted.length && digits < before) {
                        if (/\d/.test(formatted[position])) digits += 1;
                        position += 1;
                      }
                      if (document.activeElement === target) target.setSelectionRange(position, position);
                    });
                  }} />
                {contact.phone && phoneDigits(contact.phone).length !== 10 ? <span className="mt-1 block text-cui-danger">Enter a 10-digit phone number.</span> : null}
              </label>
              <TextField label="Email" type="email" value={contact.email} onChange={(value) => setContactField('email', value)} />
              <ComboboxAutocomplete label="Preferred contact" value={contact.preferred_contact} onChange={(value) => setContactField('preferred_contact', value)} options={CONTACT_METHODS} />
              <ComboboxAutocomplete label="Lead source" value={source} onChange={setSource} options={LEAD_SOURCES} required />
                <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
                  <IntakeAddressField label={kind === 'commercial' ? 'Business street address' : 'Home street address'} value={contact.street}
                    onChange={(value) => setContactField('street', value)} onSelect={(address) => setContact((prev) => ({ ...prev, ...address }))} />
                  <TextField label="City" value={contact.city} onChange={(value) => setContactField('city', value)} />
                  <div className="grid grid-cols-2 gap-3">
                    <ComboboxAutocomplete label="State" value={contact.state} onChange={(value) => setContactField('state', value)} options={stateOptions} />
                    <TextField label="ZIP" value={contact.zip} onChange={(value) => setContactField('zip', value.replace(/[^\d-]/g, '').slice(0, 10))} />
                  </div>
                </div>
            </Section>

            <button type="button" onClick={() => setShowUnderwriting((open) => !open)} className="crm-button">
              {showUnderwriting ? 'Hide underwriting details' : 'Add underwriting details'}
            </button>

            {showUnderwriting ? (
              <>
            <details className="border-b border-cui-border/70 pb-4">
              <summary className="cursor-pointer bg-cui-light px-3 py-2 text-xs font-bold uppercase tracking-wide text-cui-text">Additional applicant information (optional)</summary>
              <div className="p-3"><ApplicantDetailsFields value={details} onChange={setDetails} disabled={isSaving} personal={kind === 'personal'} searchable /></div>
            </details>

            <Section title="Coverage & current insurance" action={<button type="button" className="text-xs font-semibold text-cui-primary"
              disabled={readingDocument} onClick={() => setShowDocument((open) => !open)}>{showDocument ? 'Hide document' : 'Attach dec page'}</button>}>
              {showDocument ? <div className="sm:col-span-2">
                <FileDropZone label="Declarations page" accept=".pdf,.png,.jpg,.jpeg,.webp" resetAfterSelection disabled={readingDocument} selectedNames={declarationFile ? [declarationFile.name] : []}
                  hint="Private attachment; uploads when you save. PDF or image, up to 25 MB."
                  onFiles={(files) => {
                    const file = files[0];
                    try { if (file) validateIntakeFile(file); }
                    catch (failure) { setError(failure instanceof Error ? failure.message : 'Choose a supported PDF or image.'); return; }
                    setDeclarationFile(file ?? null); setError(null);
                  }} />
                {declarationFile ? <>
                  <button type="button" disabled={readingDocument} className="mt-2 text-xs text-cui-danger" onClick={() => setDeclarationFile(null)}>Remove selected document</button>
                  <LeadIntakeDocumentReview file={declarationFile} draft={payload} disabled={isSaving || Boolean(savedRecord)} onProcessingChange={setReadingDocument}
                    onApply={(next) => {
                      setContact((previous) => ({ ...previous, ...next.contact }));
                      setCurrent(next.current); setCoverages(next.coverages); setVehicles(next.vehicles);
                      if (next.kind === 'personal') {
                        setPersonal((previous) => ({ ...previous, prior_limits: next.prior_limits }));
                        setDrivers(next.drivers); setProperties(next.properties);
                        setQuoteDetails(next.quote_details ?? emptyPersonalQuoteDetails());
                      }
                    }} />
                </> : null}
              </div> : null}
              <p className="text-xs font-semibold text-cui-text sm:col-span-2">Coverage</p>
              <CoveragePicker options={kind === 'personal' ? PERSONAL_COVERAGES : COMMERCIAL_COVERAGES} selected={coverages} onToggle={toggleCoverage} />
              <ComboboxAutocomplete label="Current carrier" value={current.carrier}
                onChange={(value) => setCurrent((prev) => ({ ...prev, carrier: value }))}
                options={carrierOptions} allowCustom placeholder="Search appointed carriers" />
              <label className={labelCls}>
                Current policy expires (X-date)
                <input type="date" className={input} value={current.expiration} onChange={(event) => setCurrent((prev) => ({ ...prev, expiration: event.target.value }))} />
                {renewalDays !== null ? (
                  <span className={`mt-1 block text-xs ${renewalDays >= 0 && renewalDays <= 45 ? 'font-semibold text-cui-danger' : 'text-cui-muted'}`}>
                    {renewalDays < 0 ? 'Already expired — possible lapse.' : `Renews in ${renewalDays} day${renewalDays === 1 ? '' : 's'}.`}
                  </span>
                ) : null}
              </label>
              <TextField label="Current policy premium ($)" value={current.premium} onChange={(value) => setCurrent((prev) => ({ ...prev, premium: value }))} />
              <details className="sm:col-span-2" open={Boolean(current.policy_number || current.effective || current.coverage_limits || current.deductibles) || undefined}>
                <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Current policy number, dates & schedules (optional)</summary>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <TextField label="Current policy number" value={current.policy_number ?? ''} onChange={(value) => setCurrent((prev) => ({ ...prev, policy_number: value }))} />
                  <TextField label="Current policy effective date" type="date" value={current.effective ?? ''} onChange={(value) => setCurrent((prev) => ({ ...prev, effective: value }))} />
                  {(['coverage_limits', 'deductibles'] as const).map((field) => <label key={field} className={labelCls}>
                    {field === 'coverage_limits' ? 'Current coverage schedule' : 'Current deductible schedule'}
                    <textarea rows={3} className={input} value={current[field] ?? ''} maxLength={12000} onChange={(event) => setCurrent((prev) => ({ ...prev, [field]: event.target.value }))} />
                  </label>)}
                </div>
              </details>
              {kind === 'personal' && coverages.includes('auto') ? (
                <SelectField label="Current auto liability limits" value={personal.prior_limits} onChange={(value) => setPersonal((prev) => ({ ...prev, prior_limits: value }))} options={PRIOR_LIMITS} />
              ) : null}
              {kind === 'personal' && coverages.includes('umbrella') ? (
                <SelectField label="Umbrella limit wanted" value={personal.umbrella_limit} onChange={(value) => setPersonal((prev) => ({ ...prev, umbrella_limit: value }))} options={UMBRELLA_LIMITS} />
              ) : null}
            </Section>

            {kind === 'commercial' && group && group.questions.length ? (
              <Section title={`${group.label} questions`}>
                {group.questions.filter((question) => question.key !== 'residential_percentage').map((question) => question.type === 'yesno' || question.type === 'select' ? (
                  <SelectField key={question.key} label={question.label} value={answers[question.key] ?? ''}
                    onChange={(value) => setAnswers((prev) => ({ ...prev, [question.key]: value }))}
                    options={question.type === 'yesno' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : question.options ?? []} />
                ) : (
                  <TextField key={question.key} label={question.label} type={question.type === 'number' ? 'number' : 'text'} value={answers[question.key] ?? ''}
                    onChange={(value) => setAnswers((prev) => ({ ...prev, [question.key]: value }))} />
                ))}
              </Section>
            ) : null}

            {kind === 'personal' && (coverages.includes('auto') || drivers.length > 0) ? (
              <Section title={`Drivers (${drivers.length})`}>
                <div className="sm:col-span-2"><DriverIntakeFields drivers={drivers} onChange={setDrivers} disabled={isSaving} state={contact.state} applicantAddress={homeAddress} /></div>
              </Section>
            ) : null}

            {coverages.includes('auto') || coverages.includes('commercial_auto') || vehicles.length > 0 ? (
              <Section title={`Vehicles (${vehicles.length})`} action={
                <button type="button" onClick={() => setVehicles((prev) => [...prev, { ...EMPTY_VEHICLE }])} className="text-xs font-semibold text-cui-primary hover:underline">+ Add vehicle</button>
              }>
                <p className="text-xs text-cui-muted sm:col-span-2">Leave VIN empty if unknown. Garaging defaults to the contact address.</p>
                {vehicles.map((vehicle, index) => (
                  <div key={index} className="grid gap-2 rounded border border-cui-border/50 p-2 sm:col-span-2 sm:grid-cols-4">
                    <VehicleDetailsFields value={vehicle} disabled={isSaving} onChange={(details) => updateRow(setVehicles, index, {
                      year: details.year ?? '', make: details.make ?? '', model: details.model ?? '', vin: details.vin ?? '',
                    })} />
                    {kind === 'commercial' ? (
                      <SelectField label="Type" value={vehicle.vehicle_type} onChange={(value) => updateRow(setVehicles, index, { vehicle_type: value })} options={COMMERCIAL_VEHICLE_TYPES} />
                    ) : (
                      <SelectField label="Use" value={vehicle.use} onChange={(value) => updateRow(setVehicles, index, { use: value })} options={VEHICLE_USES} />
                    )}
                    <SelectField label="Ownership" value={vehicle.ownership} onChange={(value) => updateRow(setVehicles, index, { ownership: value })} options={OWNERSHIP} />
                    <details className="sm:col-span-4">
                      <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Mileage, garaging & lienholder (optional)</summary>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <QuoteDetailFields fields={[...VEHICLE_QUOTE_FIELDS, ...(kind === 'commercial' ? COMMERCIAL_VEHICLE_FIELDS : [])]} value={vehicle.quote_details ?? {}} prefix={`Vehicle ${index + 1} `}
                        onChange={(quote_details) => updateRow(setVehicles, index, { quote_details })} />
                      </div>
                    </details>
                    <div className="flex items-end">
                      <RemoveButton label={`Remove vehicle ${index + 1}`} onClick={() => setVehicles((prev) => prev.filter((_, position) => position !== index))} />
                    </div>
                  </div>
                ))}
              </Section>
            ) : null}

            {kind === 'personal' && (coverages.some((value) => PROPERTY_COVERAGES.has(value)) || properties.length > 0) ? (
              <Section title={`Properties (${properties.length})`} action={
                <button type="button" onClick={() => setProperties((prev) => [...prev, { address: '', use: '', year_built: '', roof: '', construction: '', has_pool: '', dog_breed: '' }])} className="text-xs font-semibold text-cui-primary hover:underline">+ Add property</button>
              }>
                {properties.map((property, index) => (
                  <div key={index} className="grid gap-2 rounded border border-cui-border/50 p-2 sm:col-span-2 sm:grid-cols-4">
                    <div className="sm:col-span-3">
                      <TextField label={`Property ${index + 1} address`} value={property.address} onChange={(value) => updateRow(setProperties, index, { address: value })} required />
                    </div>
                    <div className="flex items-end gap-2">
                      {homeAddress && property.address !== homeAddress ? (
                        <button type="button" onClick={() => updateRow(setProperties, index, { address: homeAddress })} className="text-xs font-semibold text-cui-primary hover:underline">Use home address</button>
                      ) : null}
                      <RemoveButton label={`Remove property ${index + 1}`} onClick={() => setProperties((prev) => prev.filter((_, position) => position !== index))} />
                    </div>
                    <SelectField label="Use" value={property.use} onChange={(value) => updateRow(setProperties, index, { use: value })} options={PROPERTY_USES} />
                    <TextField label="Year built" value={property.year_built} onChange={(value) => updateRow(setProperties, index, { year_built: value.replace(/\D/g, '').slice(0, 4) })} />
                    <SelectField label="Roof" value={property.roof} onChange={(value) => updateRow(setProperties, index, { roof: value })} options={ROOF_TYPES} />
                    <SelectField label="Construction" value={property.construction} onChange={(value) => updateRow(setProperties, index, { construction: value })} options={CONSTRUCTION_TYPES} />
                    <SelectField label="Pool" value={property.has_pool} onChange={(value) => updateRow(setProperties, index, { has_pool: value })} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
                    <TextField label="Dog breed (if any)" value={property.dog_breed} onChange={(value) => updateRow(setProperties, index, { dog_breed: value })} />
                    <details className="sm:col-span-4">
                      <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Updates, hazards & mortgagee (optional)</summary>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <QuoteDetailFields fields={PROPERTY_QUOTE_FIELDS} value={property.quote_details ?? {}} prefix={`Property ${index + 1} `}
                        onChange={(quote_details) => updateRow(setProperties, index, { quote_details })} />
                      </div>
                    </details>
                  </div>
                ))}
              </Section>
            ) : null}

            {kind === 'personal' ? <PersonalQuoteFields value={quoteDetails} onChange={setQuoteDetails} auto={coverages.includes('auto')}
              property={coverages.some((coverage) => PROPERTY_COVERAGES.has(coverage))} /> : null}
            {kind === 'commercial' ? <CommercialQuoteFields value={commercialQuoteDetails} onChange={setCommercialQuoteDetails} coverages={coverages}
              showTrade={Boolean(group?.questions.some((question) => question.key === 'residential_percentage'))} /> : null}
            <details className="rounded border border-cui-border p-3">
              <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Review before quoting ({missingQuoteDetails.length} items)</summary>
              <p className="mt-2 text-xs text-cui-muted">Not required to save a lead. Confirm carrier-specific requirements and authorizations before submitting a quote.</p>
              <ul className="mt-2 list-inside list-disc text-xs text-cui-text">{missingQuoteDetails.map((item) => <li key={item}>{item}</li>)}</ul>
            </details>
            {kind === 'commercial' || submissionFiles.length ? <Section title="Submission attachments">
              <div className="sm:col-span-2">
                <FileDropZone label="Loss runs, dec pages & schedules" multiple resetAfterSelection selectedNames={[]}
                  accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.heic,.heif,.tif,.tiff,.doc,.docx,.xls,.xlsx,.csv,.txt,.eml,.msg"
                  hint="Private files upload when saved. Up to 25 MB per file."
                  onFiles={(files) => {
                    if (files.some((file) => !file.size || file.size > 25 * 1024 * 1024 || file.name.length > 255)) {
                      setError('Choose non-empty documents up to 25 MB with names of at most 255 characters.'); return;
                    }
                    if (submissionFiles.length + files.length > 30) { setError('Choose at most 30 submission files.'); return; }
                    setSubmissionFiles((previous) => [...previous, ...files.map((file) => ({ id: crypto.randomUUID(), file }))]); setError(null);
                  }} />
                <ul className="mt-2 space-y-1">
                  {submissionFiles.map((item) => <li key={item.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="break-all">{item.file.name}</span>
                    <button type="button" className="font-semibold text-cui-danger" onClick={() => setSubmissionFiles((previous) => previous.filter((file) => file.id !== item.id))}
                      aria-label={`Remove ${item.file.name}`}>Remove</button>
                  </li>)}
                </ul>
              </div>
            </Section> : null}
            </>
            ) : null}
            <Section title="Call notes">
              <label className={`${labelCls} sm:col-span-2`}>
                Saved as a call note on the selected lead or account
                <textarea rows={3} className={input} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="What did they ask for? Anything urgent?" />
              </label>
              <SelectField label="Follow-up" value={followUpDays} onChange={setFollowUpDays} placeholder="Agency default (leads only)"
                options={[{ value: '0', label: 'No intake task' }, { value: '1', label: 'In 1 day' }, { value: '2', label: 'In 2 days' }, { value: '7', label: 'In 1 week' }]} />
            </Section>
          </fieldset>
          </div>
          </div>
          {error ? <p className="border-t border-rose-200 bg-rose-50 px-5 py-2 text-sm text-rose-700" role="alert">{error}</p> : null}
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-cui-border bg-white px-5 py-3">
              <button type="button" disabled={isSaving} onClick={() => { if (confirmDiscard()) onClose(); }} className="crm-button">{savedRecord ? 'Close (record saved)' : 'Cancel'}</button>
              {onAccountCreated ? <button type="button" disabled={isSaving || readingDocument || Boolean(savedRecord && savedRecord.target !== 'account')}
                onClick={(event) => { if (event.currentTarget.form?.reportValidity()) void submit(false, 'account'); }}
                className="rounded border border-cui-primary px-4 py-2 text-sm font-semibold text-cui-primary disabled:opacity-60">
                {isSaving && destination === 'account' ? 'Saving account...' : savedRecord?.target === 'account' ? 'Retry document upload' : 'Save as Account'}
              </button> : null}
              <button type="button" disabled={isSaving || readingDocument || Boolean(savedRecord && savedRecord.target !== 'lead')}
                onClick={(event) => { if (event.currentTarget.form?.reportValidity()) void submit(false, 'lead'); }}
                className="rounded bg-cui-primary px-4 py-2 text-sm font-semibold text-white hover:bg-cui-primary/90 disabled:opacity-60">
                {isSaving && destination === 'lead' ? 'Saving lead...' : savedRecord?.target === 'lead' ? 'Retry document upload' : 'Save as Lead'}
              </button>
            </div>
        </form>
      </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
