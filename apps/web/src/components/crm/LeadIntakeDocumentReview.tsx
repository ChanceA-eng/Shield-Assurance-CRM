'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentIntake } from '../../lib/agent-lead-intake';
import { extractPolicyInBrowser } from '../../lib/browser-policy-extraction';
import { applyLeadDocumentSuggestions, existingLeadDocumentValue, leadDocumentSuggestions } from '../../lib/lead-document-suggestions';
import { INTAKE_FIELDS, type LocalIntakeDocument } from '../../lib/policy-document-intake';

export default function LeadIntakeDocumentReview({ file, draft, disabled, onApply, onProcessingChange }: {
  file: File;
  draft: AgentIntake;
  disabled: boolean;
  onApply: (next: AgentIntake) => void;
  onProcessingChange: (processing: boolean) => void;
}): JSX.Element {
  const [document, setDocument] = useState<LocalIntakeDocument | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [reviewed, setReviewed] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSourceUrl(url);
    setDocument(null); setSelected([]); setReviewed(false); setStatus(''); setError('');
    return () => {
      URL.revokeObjectURL(url);
      controller.current?.abort(); controller.current = null;
      onProcessingChange(false);
    };
  }, [file, onProcessingChange]);
  useEffect(() => { setReviewed(false); setSelected([]); }, [draft.kind]);
  useEffect(() => { setReviewed(false); }, [draft]);
  const proposals = useMemo(() => document ? leadDocumentSuggestions(document, draft.kind) : [], [document, draft.kind]);
  const unmapped = document?.suggestions.filter((source) => !proposals.some((proposal) => proposal.source.field === source.field
    && proposal.source.value === source.value)) ?? [];
  const approved = proposals.filter((proposal) => selected.includes(proposal.id));
  const read = async (forceOcr = false): Promise<void> => {
    if (processing || disabled) return;
    const active = new AbortController();
    controller.current = active;
    setProcessing(true); onProcessingChange(true);
    setDocument(null); setSelected([]); setReviewed(false); setError(''); setStatus('Reading on this device...');
    try {
      const result = await extractPolicyInBrowser(file, active.signal, (message) => {
        if (!active.signal.aborted) setStatus(message);
      }, { forceOcr });
      if (controller.current !== active || active.signal.aborted) return;
      setDocument(result); setStatus('Choose values to apply; unchecked fields stay unchanged.');
    } catch (failure) {
      if (controller.current !== active) return;
      if (active.signal.aborted) setStatus('Reading cancelled. Retry or enter the fields manually.');
      else { setStatus(''); setError(`${failure instanceof Error ? failure.message : 'Document reading failed.'} The original can still be attached; enter missing values manually or retry.`); }
    } finally {
      if (controller.current === active) {
        controller.current = null; setProcessing(false); onProcessingChange(false);
      }
    }
  };
  const apply = (): void => {
    if (!reviewed || !approved.length || processing || disabled) return;
    try {
      onApply(applyLeadDocumentSuggestions(draft, approved));
      setSelected([]); setReviewed(false); setError('');
      setStatus(`Applied ${approved.length} selected suggestion${approved.length === 1 ? '' : 's'}. Review remaining quote information below.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not apply the selected suggestions.'); }
  };
  return <section aria-label="Declarations page review" className="mt-3 space-y-3 rounded border border-cui-border bg-cui-light p-3">
    <div className="flex flex-wrap items-center gap-2">
      {sourceUrl ? <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="crm-button">View original</a> : null}
      <button type="button" className="crm-button" disabled={disabled || processing} onClick={() => void read()}>
        {document || error ? 'Read document again' : 'Read & suggest fields'}
      </button>
      {document || error ? <button type="button" className="crm-button" disabled={disabled || processing} onClick={() => void read(true)}>Retry with OCR</button> : null}
      {processing ? <button type="button" className="crm-button" onClick={() => controller.current?.abort()}>Cancel reading</button> : null}
    </div>
    {status ? <p role="status" className="text-xs text-cui-muted">{status}</p> : null}
    {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
    {document ? <>
      {document.kind === 'unknown' || document.kind === 'id_card' ? <p role="status" className="text-xs text-cui-danger">
        {document.kind === 'id_card' ? 'An ID card may omit limits and deductibles.' : 'Document type not recognized.'} Check every selection against the original.
      </p> : null}
      {document.pages.some((page) => page.method === 'ocr' && (page.confidence ?? 0) < 80) ? <p role="status" className="text-xs text-cui-danger">
        Low-confidence OCR. Verify the original or use a clearer scan.
      </p> : null}
      {proposals.length ? <div className="space-y-2">
        {proposals.map((proposal) => {
          const current = existingLeadDocumentValue(draft, proposal);
          const matches = current === proposal.display || Boolean(current && ['vehicle', 'driver', 'property', 'coverage'].includes(proposal.change.target));
          const conflicting = proposals.filter((item) => item.group === proposal.group).length > 1;
          return <div key={proposal.id} className="rounded border border-cui-border bg-white p-2 text-xs">
            <label className="flex items-start gap-2 font-semibold text-cui-text">
              <input type="checkbox" className="mt-0.5" disabled={disabled || matches} checked={selected.includes(proposal.id)}
                aria-label={`Apply ${proposal.label}: ${proposal.display}`}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelected((previous) => [...previous.filter((id) => !proposals.some((item) => item.id === id && item.group === proposal.group)),
                    ...(checked ? [proposal.id] : [])]);
                  setReviewed(false);
                }} />
              <span className="min-w-0 flex-1">
                {proposal.label}
                <span className="mt-1 grid gap-2 font-normal sm:grid-cols-2">
                  <span className="break-words text-cui-muted">Current: {current || 'Empty'}</span>
                  <span className="whitespace-pre-wrap break-words">Suggested: {proposal.display}</span>
                </span>
              </span>
            </label>
            {current && !matches ? <p className="mt-1 text-cui-danger">Selecting this replaces the current value.</p> : null}
            {conflicting ? <p className="mt-1 text-cui-danger">Different values found. Choose only the correct one.</p> : null}
            <details className="mt-1 text-cui-muted"><summary className="cursor-pointer">Source page {proposal.source.page}</summary>
              <pre className="mt-1 whitespace-pre-wrap break-words font-sans">{proposal.source.excerpt}</pre>
            </details>
          </div>;
        })}
        <label className="flex items-start gap-2 text-xs font-semibold text-cui-text">
          <input type="checkbox" disabled={disabled} checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
          I checked the selected values and replacements against the original document.
        </label>
        <button type="button" className="crm-button-primary" disabled={disabled || !reviewed || !approved.length} onClick={apply}>
          Apply selected suggestions ({approved.length})
        </button>
      </div> : <p role="status" className="text-xs text-cui-danger">No fields could be mapped safely. Retry with OCR or enter them manually.</p>}
      {unmapped.length ? <details>
        <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Needs manual review ({unmapped.length})</summary>
        {unmapped.map((source, index) => <p key={index} className="mt-2 whitespace-pre-wrap break-words text-xs text-cui-text">
          {INTAKE_FIELDS[source.field]} (page {source.page}): {source.value}
        </p>)}
      </details> : null}
      <details>
        <summary className="cursor-pointer text-xs font-semibold text-cui-primary">Read source text</summary>
        {document.pages.map((page) => <details key={page.page} className="mt-2 text-xs">
          <summary className="cursor-pointer">Page {page.page} - {page.method === 'ocr' ? `OCR ${Math.round(page.confidence ?? 0)}%` : 'PDF text'}</summary>
          <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words font-sans">{page.text}</pre>
        </details>)}
      </details>
    </> : null}
  </section>;
}
