'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecordTarget } from '@crm/shared';
import { downloadAccountDocument, uploadAccountDocument } from '../../lib/account-document-client';
import { INTAKE_FIELDS, type IntakeField } from '../../lib/policy-document-intake';
import type { QuoteIntakeJob, QuoteIntakeSource } from '../../lib/quote-intake-result';
import { workspaceFetch, workspacePages } from '../../lib/workspace-fetch';
import FileDropZone from '../ui/FileDropZone';

const errorMessages: Record<string, string> = {
  unreadable: 'The file could not be read. Check for damage or unreadable pages.',
  unsupported: 'The file type or its contents are not supported.',
  encrypted: 'The file is encrypted or password-protected.',
  unsafe: 'The private safety scan blocked this file.',
  too_large: 'The file exceeds a processing limit. Review or split the source, then retry.',
  processing_failed: 'The private worker or on-device AI could not process this file. Check Ollama, then retry.',
  storage_unavailable: 'The original could not be read from private storage.',
  worker_interrupted: 'The private worker was interrupted repeatedly.',
};

export default function QuoteDocumentIntake({ accountId, target, onProcessed, onUseSource, formOpen, purpose = 'quote' }: {
  accountId: string; target: RecordTarget; onProcessed: () => void;
  onUseSource: (source: QuoteIntakeSource, fileId: string, jobId: string, index: number) => void; formOpen: boolean;
  purpose?: 'quote' | 'policy';
}): JSX.Element {
  const endpoint = `/api/clients/${accountId}/quote-intake`;
  const [jobs, setJobs] = useState<QuoteIntakeJob[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const uploaded = useRef<{ file: File; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [online, setOnline] = useState<boolean | null>(null);
  const seen = useRef(new Set<string>());
  const currentEndpoint = useRef(endpoint);
  currentEndpoint.current = endpoint;
  const load = useCallback(async () => {
    const [rows, health] = await Promise.all([
      workspacePages<QuoteIntakeJob>(`${endpoint}?list=1&purpose=${purpose}`, 100, 'page'),
      workspaceFetch<{ available: boolean }>(`${endpoint}?health=1`),
    ]);
    if (currentEndpoint.current !== endpoint) return;
    setJobs(rows); setOnline(health.available);
    const completed = rows.filter((row) => row.state === 'completed' && !seen.current.has(row.id));
    if (completed.length) {
      completed.forEach((row) => seen.current.add(row.id));
      onProcessed();
    }
  }, [endpoint, onProcessed, purpose]);
  useEffect(() => {
    let active = true;
    seen.current.clear(); uploaded.current = null; setFile(null); setJobs([]); setOnline(null); setError('');
    const refresh = (): void => {
      void load().catch(() => { if (active) setError(`${purpose === 'quote' ? 'Quote' : 'Policy'} document status could not be loaded.`); });
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [load, purpose]);
  const upload = async (): Promise<void> => {
    if (!file || busy) return;
    setBusy(true); setError('');
    try {
      let documentId = uploaded.current?.file === file ? uploaded.current.id : null;
      if (!documentId) {
        const result = await uploadAccountDocument(accountId, file);
        if (!result.ok) throw new Error(result.message);
        documentId = result.document.id;
        if (currentEndpoint.current !== endpoint) return;
        uploaded.current = { file, id: documentId };
      }
      await workspaceFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_id: documentId, lead_id: target.type === 'lead' ? target.id : null, purpose }) });
      uploaded.current = null; setFile(null);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : `${purpose === 'quote' ? 'Quote' : 'Policy'} upload could not be started.`);
    } finally { setBusy(false); }
  };
  const retry = async (id: string): Promise<void> => {
    setBusy(true); setError('');
    try {
      await workspaceFetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      await load();
    } catch (failure) { setError(failure instanceof Error ? failure.message : `${purpose === 'quote' ? 'Quote' : 'Policy'} processing could not be retried.`); }
    finally { setBusy(false); }
  };
  return <section aria-label={`${purpose === 'quote' ? 'Quote' : 'Policy'} document intake`} className="space-y-3 rounded border border-cui-border bg-white p-3">
    <h4 className="font-semibold text-cui-text">Upload a {purpose}</h4>
    <p className="text-xs text-cui-muted">The private worker reads the document with on-device AI. Review the extracted information before saving.</p>
    {online === false ? <p role="status" className="text-sm text-cui-warning">The private worker is offline or unavailable. Uploads remain queued until it resumes.</p> : null}
    <FileDropZone label={`${purpose === 'quote' ? 'Quote' : 'Policy'} document`} accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.xls,.csv,.txt,.eml,.msg"
      hint="PDF, image, DOCX, Excel, CSV, text or email; up to 25 MB."
      disabled={busy} resetAfterSelection selectedNames={file ? [file.name] : []}
      onFiles={(files) => { setFile(files[0] ?? null); uploaded.current = null; setError(''); }} />
    <button type="button" disabled={!file || busy} onClick={() => void upload()} className="crm-button crm-button-primary">
      {busy ? 'Working...' : `Upload and read ${purpose}`}
    </button>
    {error ? <p role="alert" className="text-sm text-cui-danger">{error} {uploaded.current ? 'The original is stored; retry to queue it.' : ''}</p> : null}
    {jobs.filter((job) => job.state !== 'completed' || job.result?.some((_, index) => !job.reviewed_sources?.includes(index))).map((job) => <article key={job.id} className="rounded border border-cui-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="text-sm font-semibold text-cui-primary underline" onClick={() => {
          void downloadAccountDocument({ file_name: job.file?.file_name ?? `${purpose === 'quote' ? 'Quote' : 'Policy'} document`,
            download_url: `/api/clients/${accountId}/files/${job.file_id}/download` })
            .then((result) => { if (!result.ok) setError(result.message); });
        }}>{job.file?.file_name ?? `${purpose === 'quote' ? 'Quote' : 'Policy'} document`}</button>
        <span className="text-xs font-semibold capitalize text-cui-muted">{job.state}</span>
      </div>
      {job.state === 'queued' || job.state === 'processing' ? <p className="mt-1 text-xs text-cui-muted">Processing continues on the private worker.</p> : null}
      {job.state === 'failed' ? <div role="alert" className="mt-2 text-sm text-cui-danger">
        {errorMessages[job.error_code ?? ''] ?? 'Processing failed.'}
        <button type="button" disabled={busy} onClick={() => void retry(job.id)} className="ml-2 font-semibold underline">Retry</button>
      </div> : null}
      {job.result?.map((source, index) => job.reviewed_sources?.includes(index) ? null : <details key={`${job.id}-${index}`} className="mt-2 rounded border border-cui-border p-2">
        <summary className="cursor-pointer text-sm font-semibold">{source.source_name} · {source.quote_id ? 'Draft quote saved' : 'Review needed'}</summary>
        <p className="mt-1 text-xs text-cui-muted">{source.extraction_method === 'local_ai'
          ? 'Read by private on-device AI; confirm extracted details against the source.'
          : 'Basic text scan only; AI extraction did not run.'}</p>
        {source.warnings.map((warning, i) => <p key={i} className="mt-1 text-xs text-cui-warning">{warning}</p>)}
        {source.pages.length ? <button type="button" disabled={formOpen}
          onClick={() => onUseSource(source, job.file_id, job.id, index)} className="mt-2 text-xs font-semibold text-cui-primary disabled:opacity-50">
          {source.quote_id ? 'Review saved draft' : `Review and save extracted ${purpose}`}
        </button> : null}
        <dl className="mt-2 space-y-2">
          {(Object.entries(source.fields) as Array<[IntakeField, NonNullable<typeof source.fields[IntakeField]>]>).map(([field, candidate]) =>
            <div key={field} className="text-sm">
              <dt className="font-semibold">{field === 'premium' ? 'Quoted premium' : INTAKE_FIELDS[field]}
                {candidate.state === 'conflict' ? ' — conflicting values' : ''}</dt>
              {candidate.values.map((value, i) => <dd key={i} className="whitespace-pre-wrap">{value.value} <span className="text-xs text-cui-muted">(page {value.page})</span></dd>)}
            </div>)}
        </dl>
        {source.pages.map((page, i) => <details key={i} className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Source page {page.page}{page.method === 'ocr' ? ' (OCR)' : ''}</summary>
          <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap text-xs">{page.text}</pre>
        </details>)}
      </details>)}
    </article>)}
  </section>;
}
