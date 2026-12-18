'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecordTarget } from '@crm/shared';
import { QUOTE_DETAIL_FIELDS, QUOTE_STATUSES, type QuoteKind, type QuoteOption, type QuoteHistoryEntry } from '../../lib/quote-options';
import { formatArizonaDateTime } from '../../lib/arizona-time';
import { workspaceFetch, workspacePages } from '../../lib/workspace-fetch';
import QuoteDocumentIntake from './QuoteDocumentIntake';
import { quoteIntakeNotes, type QuoteIntakeSource } from '../../lib/quote-intake-result';
import type { IntakeField } from '../../lib/policy-document-intake';
import Link from 'next/link';
import { useUnsavedChanges, useWorkspaceNavigation } from '../../context/WorkspaceNavigationContext';
import * as Dialog from '@radix-ui/react-dialog';
import type { IntakeSection } from '../../lib/agent-lead-intake';
import PersonalAutoReadiness from './PersonalAutoReadiness';

const empty = () => ({ carrier: '', line_of_business: '', premium: '', effective_date: '', expiration_date: '',
  limits: '', deductibles: '', notes: '', status: 'draft' });
function quoteKind(line: string): QuoteKind | null {
  if (/commercial/i.test(line)) return 'Commercial';
  if (/auto/i.test(line)) return 'Auto';
  if (/home/i.test(line)) return 'Home';
  return null;
}

function QuoteHistory({ endpoint, quote }: { endpoint: string; quote: QuoteOption }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<QuoteHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const load = async (): Promise<void> => {
    if (pending.current) return;
    pending.current = true;
    setLoading(true); setError('');
    try {
      const cursor = items.at(-1)?.id;
      const rows = await workspaceFetch<QuoteHistoryEntry[]>(`${endpoint}&history_quote_id=${quote.id}${cursor === undefined ? '' : `&before_id=${cursor}`}`);
      if (!Array.isArray(rows)) throw new Error('The server returned an invalid quote history.');
      setItems((previous) => [...previous, ...rows]);
      setMore(rows.length === 100); setLoaded(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Quote history could not be loaded.');
    } finally { pending.current = false; setLoading(false); }
  };
  return <div className="mt-3">
    <button type="button" aria-expanded={open} aria-controls={`quote-history-${quote.id}`}
      onClick={() => { setOpen(!open); if (!open && !loaded) void load(); }}
      className="text-xs font-semibold text-cui-primary">{open ? 'Hide' : 'View'} history for {quote.carrier}</button>
    {open ? <section id={`quote-history-${quote.id}`} aria-label={`Quote history for ${quote.carrier}`}
      className="mt-2 space-y-3 rounded border border-cui-border bg-cui-body/40 p-3">
      <p className="text-xs text-cui-muted">Newest first. Times in Arizona.</p>
      {loading ? <p role="status" className="text-sm text-cui-muted">Loading quote history...</p> : null}
      {error ? <div role="alert" className="text-sm text-cui-danger">{error}
        <button type="button" disabled={loading} onClick={() => void load()} className="ml-2 font-semibold underline">Retry history</button></div> : null}
      {loaded && !items.length ? <p className="text-sm text-cui-muted">No saved revisions found.</p> : null}
      {items.map((entry) => <details key={entry.id} className="rounded border border-cui-border bg-white p-3">
        <summary className="cursor-pointer text-sm font-semibold text-cui-text">
          {formatArizonaDateTime(entry.changed_at)} · {entry.snapshot.status} · {entry.snapshot.updated_by}
        </summary>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-cui-muted">Carrier</dt><dd>{entry.snapshot.carrier}</dd></div>
          <div><dt className="text-xs text-cui-muted">Line of business</dt><dd>{entry.snapshot.line_of_business}</dd></div>
          <div><dt className="text-xs text-cui-muted">Quoted premium</dt><dd>{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(entry.snapshot.premium))}</dd></div>
          <div><dt className="text-xs text-cui-muted">Quoted term</dt><dd>{entry.snapshot.effective_date ?? 'Not set'} - {entry.snapshot.expiration_date ?? 'Not set'}</dd></div>
          {(['limits', 'deductibles', 'notes'] as const).map((field) => <div key={field} className="sm:col-span-2">
            <dt className="text-xs capitalize text-cui-muted">{field}</dt><dd className="whitespace-pre-wrap">{entry.snapshot[field] || 'Not recorded'}</dd>
          </div>)}
          {Object.values(QUOTE_DETAIL_FIELDS).flat().map(({ key, label }) => entry.snapshot.details?.[key]
            ? <div key={key} className="sm:col-span-2"><dt className="text-xs text-cui-muted">{label}</dt>
              <dd className="whitespace-pre-wrap">{entry.snapshot.details[key]}</dd></div> : null)}
          <div className="sm:col-span-2"><dt className="text-xs text-cui-muted">Originally saved by</dt><dd>{entry.snapshot.created_by} · {formatArizonaDateTime(entry.snapshot.created_at)}</dd></div>
        </dl>
      </details>)}
      {more && !error ? <button type="button" disabled={loading} onClick={() => void load()}
        className="text-xs font-semibold text-cui-primary disabled:opacity-50">Load older revisions</button> : null}
    </section> : null}
  </div>;
}

export default function QuoteOptionsPanel({ target, refreshToken, accountId, intakeReview, active = true, onReviewAssets, onIntakeRequest }: {
  intakeReview?: IntakeSection;
  target: RecordTarget; refreshToken?: string | null; accountId: string | null;
  active?: boolean; onReviewAssets?: () => void; onIntakeRequest?: () => void;
  contact: { full_name: string | null; email?: string | null; phone?: string | null; address?: string | null; line_of_business?: string | null };
}): JSX.Element {
  const [items, setItems] = useState<QuoteOption[]>([]);
  const { navigate } = useWorkspaceNavigation();
  const [form, setForm] = useState(empty);
  const [baseline, setBaseline] = useState('');
  const [editing, setEditing] = useState<QuoteOption | null>(null);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<'choose' | 'upload' | 'form' | null>(null);
  const [kind, setKind] = useState<QuoteKind>('Auto');
  const [details, setDetails] = useState<Record<string, string>>({});
  const [detailBaseline, setDetailBaseline] = useState('{}');
  const { confirmDiscard } = useUnsavedChanges(open && (JSON.stringify(form) !== baseline || JSON.stringify(details) !== detailBaseline));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const saveId = useRef<string | null>(null);
  const sourceFile = useRef<string | null>(null);
  const [review, setReview] = useState<{ source: QuoteIntakeSource; jobId: string; index: number } | null>(null);
  const [attested, setAttested] = useState(false);
  const endpoint = `/api/quote-options?record_type=${target.type}&record_id=${target.id}`;
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try { setItems(await workspacePages<QuoteOption>(endpoint, 100, 'page')); setError(''); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Quote options could not be loaded.'); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => { void load(); }, [load, refreshToken]);
  const save = async (): Promise<void> => {
    setBusy(true);
    let quoteSaved = false;
    try {
      saveId.current ??= crypto.randomUUID();
      const saved = await workspaceFetch<QuoteOption>(endpoint, { method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, details, id: editing?.id ?? saveId.current, expected_updated_at: editing?.updated_at }) });
      if (review) {
        quoteSaved = true;
        setEditing(saved);
        if (sourceFile.current) await workspaceFetch(`/api/placement-documents?account_id=${saved.client_id}&type=quote&id=${saved.id}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: sourceFile.current }),
        });
        await workspaceFetch(`/api/clients/${saved.client_id}/quote-intake`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reviewed', id: review.jobId, source_index: review.index, record_id: saved.id }),
        });
      }
      setOpen(false); setDialog(null); setEditing(null); setForm(empty()); setDetails({}); setReview(null); setAttested(false); saveId.current = null; sourceFile.current = null;
      await load();
    } catch (failure) {
      setError(quoteSaved ? `The quote was saved, but document review could not be completed. ${failure instanceof Error ? failure.message : 'Retry to finish.'}`
        : failure instanceof Error ? failure.message : 'Quote save failed. Your draft is retained.');
    }
    finally { setBusy(false); }
  };
  const useSource = (source: QuoteIntakeSource, fileId: string, jobId: string, index: number): void => {
    const saved = source.quote_id ? items.find((item) => item.id === source.quote_id) : null;
    if (source.quote_id && !saved) {
      setError('The saved draft could not be loaded. Close this dialog and refresh the quotes before reviewing it.');
      return;
    }
    const value = (field: IntakeField): string => {
      const candidate = source.fields[field];
      return candidate?.state === 'found' ? candidate.values[0]?.value ?? '' : '';
    };
    const details = (field: IntakeField): string => [...new Set(source.fields[field]?.values.map((entry) => entry.value) ?? [])].join('\n');
    const draft = saved ? { ...saved, premium: String(saved.premium), effective_date: saved.effective_date ?? '',
      expiration_date: saved.expiration_date ?? '' } : { ...empty(), carrier: value('carrier'), line_of_business: value('line_of_business'), premium: value('premium'),
      effective_date: value('effective_date'), expiration_date: value('expiration_date'),
      limits: details('coverage_limits'), deductibles: details('deductibles'), notes: quoteIntakeNotes(source.fields) };
    const savedDetails = saved?.details ?? {};
    setForm(draft); setBaseline(JSON.stringify(draft)); setEditing(saved ?? null); setDetails(savedDetails); setDetailBaseline(JSON.stringify(savedDetails));
    setKind(quoteKind(draft.line_of_business) ?? 'Auto'); saveId.current = null; sourceFile.current = saved ? null : fileId;
    setReview({ source, jobId, index }); setAttested(false); setOpen(true); setDialog('form'); setError('');
  };
  const closeDialog = (): void => {
    if (busy || (open && !confirmDiscard())) return;
    setDialog(null); setOpen(false); setEditing(null); setDetails({}); setReview(null); setAttested(false); saveId.current = null; sourceFile.current = null;
  };
  const startManual = (selected: QuoteKind): void => {
    const draft = { ...empty(), line_of_business: selected };
    setKind(selected); setDetails({}); setDetailBaseline('{}'); setReview(null); setAttested(false); setForm(draft); setBaseline(JSON.stringify(draft)); setEditing(null);
    saveId.current = null; sourceFile.current = null; setOpen(true); setDialog('form'); setError('');
  };
  return <section aria-label="Quote options" className="space-y-3">
    {intakeReview ? <details className="rounded border border-cui-border p-3">
      <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Review intake before quoting</summary>
      <p className="mt-2 text-xs text-cui-muted">At intake capture. Confirm any later updates and carrier-specific requirements.</p>
      <ul className="mt-2 list-inside list-disc text-xs">{intakeReview.fields.map((field) => <li key={field.label}>{field.label}: {field.value}</li>)}</ul>
    </details> : null}
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-semibold text-cui-text">Quotes</h3>
      <button type="button" disabled={loading} onClick={() => setDialog('choose')}
        className="crm-button crm-button-primary">Add quote</button>
    </div>
    <PersonalAutoReadiness target={target} active={active} onReviewAssets={onReviewAssets}
      onReviewDocuments={accountId ? () => setDialog('upload') : undefined} onIntakeRequest={onIntakeRequest} />
    {error && !dialog ? <p role="alert" className="rounded border border-cui-danger/30 bg-cui-danger/10 p-3 text-sm text-cui-danger">{error}
      <button type="button" onClick={() => void load()} className="ml-2 font-semibold underline">Refresh quotes</button></p> : null}
    <Dialog.Root open={dialog !== null} onOpenChange={(value) => { if (!value) closeDialog(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[91] max-h-[90vh] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-cui-border bg-white p-4 shadow-xl">
          <div className="mb-3 flex items-center justify-between gap-3">
            <Dialog.Title className="text-lg font-semibold">{dialog === 'upload' ? 'Upload quote' : dialog === 'form' ? editing ? 'Edit quote' : 'Review quote' : 'Add quote'}</Dialog.Title>
            <button type="button" onClick={closeDialog} disabled={busy} className="crm-button">Close</button>
          </div>
          <Dialog.Description className="sr-only">Add or review a quote for this record.</Dialog.Description>
          {error ? <p role="alert" className="mb-3 rounded border border-cui-danger/30 bg-cui-danger/10 p-3 text-sm text-cui-danger">{error}</p> : null}
          {dialog === 'choose' ? <div className="space-y-3">
            {!accountId ? <p role="alert" className="text-sm text-cui-warning">Link this lead to an account before adding a quote.</p> : null}
            <button type="button" disabled={!accountId} className="crm-button crm-button-primary" onClick={() => setDialog('upload')}>Upload a quote</button>
            <fieldset disabled={!accountId} className="rounded border border-cui-border p-3">
              <legend className="px-1 text-sm font-semibold">Enter manually</legend>
              <p className="mb-2 text-xs text-cui-muted">Choose the coverage type.</p>
              <div className="flex flex-wrap gap-2">{(['Auto', 'Home', 'Commercial'] as const).map((value) =>
                <button key={value} type="button" className="crm-button" onClick={() => startManual(value)}>{value}</button>)}</div>
            </fieldset>
          </div> : null}
          {dialog === 'upload' && accountId ? <QuoteDocumentIntake key={`${accountId}:${target.type}:${target.id}`} accountId={accountId}
            target={target} onProcessed={load} onUseSource={useSource} formOpen={open} /> : null}
    {open ? <form aria-label="Quote option form" onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-3 rounded border border-cui-border bg-white p-3">
      {review ? <details className="rounded border border-cui-border p-3">
        <summary className="cursor-pointer text-sm font-semibold text-cui-primary">Source evidence</summary>
        {review.source.warnings.map((warning, index) => <p key={index} className="mt-2 text-xs text-cui-warning">{warning}</p>)}
        {review.source.pages.map((page, index) => <details key={index} className="mt-2 text-xs">
          <summary className="cursor-pointer">Page {page.page}</summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words">{page.text}</pre>
        </details>)}
      </details> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {(['carrier', 'line_of_business', 'premium', 'effective_date', 'expiration_date'] as const).map((key) =>
          <label key={key} className="block text-xs font-semibold text-cui-text">{key[0].toUpperCase() + key.slice(1).replaceAll('_', ' ')}
            <input required={['carrier', 'line_of_business', 'premium'].includes(key)} type={key === 'premium' ? 'number' : key.endsWith('_date') ? 'date' : 'text'}
              min={key === 'premium' ? 0 : undefined} step={key === 'premium' ? '0.01' : undefined}
              value={form[key]} onChange={(event) => setForm((previous) => ({ ...previous, [key]: event.target.value }))}
              className="mt-1 w-full rounded border border-cui-border px-2 py-2 text-sm font-normal" />
          </label>)}
        <label className="block text-xs font-semibold text-cui-text">Quote status
          <select value={form.status} onChange={(event) => setForm((previous) => ({ ...previous, status: event.target.value }))}
            className="mt-1 w-full rounded border border-cui-border px-2 py-2 text-sm font-normal">
            {QUOTE_STATUSES.map((status) => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
          </select>
        </label>
      </div>
      {(['limits', 'deductibles', 'notes'] as const).map((key) => <label key={key} className="block text-xs font-semibold capitalize text-cui-text">{key}
        <textarea value={form[key]} onChange={(event) => setForm((previous) => ({ ...previous, [key]: event.target.value }))}
          className="mt-1 w-full rounded border border-cui-border px-2 py-2 text-sm font-normal" rows={2} />
      </label>)}
      {!sourceFile.current && quoteKind(form.line_of_business) ? QUOTE_DETAIL_FIELDS[quoteKind(form.line_of_business) ?? kind].map(({ key, label, placeholder }) =>
        <label key={key} className="block text-xs font-semibold text-cui-text">{label}
          <textarea value={details[key] ?? ''} placeholder={placeholder} onChange={(event) => setDetails((previous) => ({ ...previous, [key]: event.target.value }))}
            className="crm-input mt-1 w-full font-normal" rows={2} />
        </label>) : null}
      {review ? <label className="flex items-start gap-2 text-xs"><input type="checkbox" required checked={attested} onChange={(event) => setAttested(event.target.checked)} />
        I checked this quote against the original document.</label> : null}
      <div className="flex gap-2"><button disabled={busy} className="rounded bg-cui-primary px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving...' : 'Save quote option'}</button>
        <button type="button" disabled={busy} onClick={closeDialog} className="rounded border border-cui-border px-3 py-2 text-sm">Cancel</button></div>
    </form> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    {loading ? <p className="text-sm text-cui-muted">Loading quote options...</p> : !items.length && !error ? <p className="text-sm text-cui-muted">No saved quote options.</p> : null}
    {items.map((item) => <article key={item.id} className="rounded border border-cui-border bg-white p-3">
      <div className="flex justify-between gap-2"><h4 className="font-semibold text-cui-text">{item.carrier} · {item.line_of_business}</h4>
        <span className="text-xs font-semibold capitalize text-cui-primary">{item.status}</span></div>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs font-semibold text-cui-muted">Premium</dt><dd>{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(item.premium))}</dd></div>
        <div><dt className="text-xs font-semibold text-cui-muted">Term</dt><dd>{item.effective_date ?? 'Not set'} - {item.expiration_date ?? 'Not set'}</dd></div>
        {([['Coverage limits', item.limits], ['Deductibles', item.deductibles], ['Details', item.notes]] as const).map(([label, value]) => value
          ? <div key={label} className="sm:col-span-2"><dt className="text-xs font-semibold text-cui-muted">{label}</dt>
            <dd className="whitespace-pre-wrap break-words">{value}</dd></div> : null)}
        {Object.values(QUOTE_DETAIL_FIELDS).flat().map(({ key, label }) => item.details?.[key]
          ? <div key={key} className="sm:col-span-2"><dt className="text-xs font-semibold text-cui-muted">{label}</dt>
            <dd className="whitespace-pre-wrap break-words">{item.details[key]}</dd></div> : null)}
      </dl>
      <button type="button" disabled={open} onClick={() => { const draft = { ...item, premium: String(item.premium),
        effective_date: item.effective_date ?? '', expiration_date: item.expiration_date ?? '' }; const savedDetails = item.details ?? {};
        setEditing(item); setDetails(savedDetails); setDetailBaseline(JSON.stringify(savedDetails)); setKind(quoteKind(item.line_of_business) ?? 'Auto');
        setForm(draft); setBaseline(JSON.stringify(draft)); setOpen(true); setDialog('form'); setError(''); }}
        className="mt-2 text-xs font-semibold text-cui-primary disabled:opacity-50">Edit quote from {item.carrier}</button>
      {item.status === 'accepted' ? <button type="button" onClick={() => navigate(
        `/policies?account_id=${item.client_id}&quote_id=${item.id}${target.type === 'lead' && item.lead_id === target.id ? `&lead_id=${target.id}` : ''}`)}
        className="ml-3 mt-2 text-xs font-semibold text-cui-primary">Record policy from {item.carrier}</button> : null}
      <Link href={`/clients/${item.client_id}?tab=files&placement_type=quote&placement_id=${encodeURIComponent(item.id)}`}
        className="ml-3 mt-2 text-xs font-semibold text-cui-primary">Quote documents</Link>
      <QuoteHistory key={`${endpoint}:${item.id}:${item.updated_at}`} endpoint={endpoint} quote={item} />
    </article>)}
  </section>;
}
