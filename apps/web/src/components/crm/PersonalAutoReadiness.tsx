'use client';

import { useEffect, useRef, useState } from 'react';
import type { RecordTarget } from '@crm/shared';
import { useStaffAccess } from '../../context/StaffWorkspaceContext';
import { formatArizonaDateTime } from '../../lib/arizona-time';
import type { AutoDecisionSnapshot } from '../../lib/personal-auto-decision';
import { workspaceFetch } from '../../lib/workspace-fetch';
import InfoHint from '../ui/InfoHint';

type Decision = { id: string; actor_name: string; decision: 'ready' | 'exception'; reason: string | null;
  fingerprint: string; snapshot: AutoDecisionSnapshot; created_at: string };
type Review = { fingerprint: string; snapshot: AutoDecisionSnapshot; canMarkReady: boolean; decision: Decision | null; history: Decision[] };

export default function PersonalAutoReadiness({ target, active, onReviewAssets, onReviewDocuments, onIntakeRequest }: {
  target: RecordTarget; active: boolean; onReviewAssets?: () => void; onReviewDocuments?: () => void; onIntakeRequest?: () => void;
}): JSX.Element {
  const access = useStaffAccess();
  const canEdit = access.mode === 'legacy' || access.grants['policies.edit'] === 'agency' || access.grants['policies.edit'] === 'assigned';
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [exceptionOpen, setExceptionOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const url = `/api/personal-auto-readiness?record_type=${target.type}&record_id=${encodeURIComponent(target.id)}`;

  useEffect(() => {
    if (!open || !active) return;
    let current = true;
    setReview(null); setLoading(true); setError('');
    void workspaceFetch<Review>(url)
      .then((result) => { if (current) setReview(result); })
      .catch((failure: unknown) => { if (current) setError(failure instanceof Error ? failure.message : 'Review could not be loaded.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, active, url, version]);

  const save = async (decision: 'ready' | 'exception'): Promise<void> => {
    if (!review || savingRef.current) return;
    savingRef.current = true;
    setSaving(true); setError('');
    try {
      await workspaceFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, fingerprint: review.fingerprint, ...(decision === 'exception' ? { reason } : {}) }) });
      setReason(''); setExceptionOpen(false); setVersion((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Decision could not be saved.');
    } finally { savingRef.current = false; setSaving(false); }
  };

  return <section aria-label="Personal auto review" className="rounded border border-cui-border p-3">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2"><h4 className="text-sm font-semibold">Personal auto review</h4>
        <InfoHint label="About personal auto review">This records an agent's review of saved information, not carrier approval or verified eligibility.</InfoHint>
      </div>
      <button type="button" className="crm-button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Review'}</button>
    </div>
    {open ? <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-3 text-xs font-semibold text-cui-primary">
        <button type="button" onClick={() => setVersion((value) => value + 1)}>Refresh</button>
        {onReviewAssets ? <button type="button" onClick={onReviewAssets}>Assets</button> : null}
        {onReviewDocuments ? <button type="button" onClick={onReviewDocuments}>Quote documents</button> : null}
        {onIntakeRequest ? <button type="button" onClick={onIntakeRequest}>Request information</button> : null}
      </div>
      {loading ? <p role="status" className="text-sm text-cui-muted">Loading review...</p> : null}
      {error ? <p role="alert" className="text-sm text-cui-danger">{error} <button type="button" className="font-semibold underline" onClick={() => setVersion((value) => value + 1)}>Refresh</button></p> : null}
      {review ? <>
        <ul className="space-y-1 text-sm">{review.snapshot.items.map((item) => <li key={item.label}>
          <span className="font-semibold">{item.label}:</span> {item.recorded ? 'Recorded' : 'Needs review'}
          {!item.recorded && item.evidence ? <span className="text-cui-muted"> - {item.evidence}</span> : null}
        </li>)}</ul>
        {review.snapshot.warnings.map((warning) => <p key={warning.id} className="text-sm text-cui-danger">{warning.message}{warning.evidence ? ` - ${warning.evidence}` : ''}</p>)}
        <div className="border-t border-cui-border pt-3">
          {review.decision ? <p className="text-sm"><span className="font-semibold">
            {review.decision.fingerprint !== review.fingerprint ? 'Review changed' : review.decision.decision === 'ready' ? 'Marked ready' : 'Exception recorded'}
          </span> - {review.decision.actor_name}, {formatArizonaDateTime(review.decision.created_at)}
            {review.decision.reason ? ` - ${review.decision.reason}` : ''}</p> : <p className="text-sm text-cui-muted">No decision recorded.</p>}
          {canEdit ? <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="crm-button-primary" disabled={saving || !review.canMarkReady} onClick={() => void save('ready')}>Mark ready</button>
            <button type="button" className="crm-button" disabled={saving} aria-expanded={exceptionOpen} onClick={() => setExceptionOpen(!exceptionOpen)}>Record exception</button>
          </div> : null}
          {exceptionOpen && canEdit ? <div className="mt-2 space-y-2">
            <label className="block text-sm font-semibold" htmlFor={`auto-exception-${target.id}`}>Exception reason</label>
            <textarea id={`auto-exception-${target.id}`} className="crm-input w-full" maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
            <button type="button" className="crm-button-primary" disabled={saving || !reason.trim()} onClick={() => void save('exception')}>Save exception</button>
          </div> : null}
          {review.history.length ? <details className="mt-2 text-sm"><summary className="cursor-pointer">Decision history</summary>
            <ul className="mt-2 space-y-2">{review.history.map((entry) => <li key={entry.id}>
              <details><summary className="cursor-pointer">{entry.decision === 'ready' ? 'Marked ready' : 'Exception'} - {entry.actor_name}, {formatArizonaDateTime(entry.created_at)}</summary>
                {entry.reason ? <p>{entry.reason}</p> : null}
                <ul className="ml-4 list-disc">{entry.snapshot.items.map((item) => <li key={item.label}>{item.label}: {item.recorded ? 'Recorded' : 'Needs review'}</li>)}
                  {entry.snapshot.warnings.map((warning) => <li key={warning.id}>{warning.message}{warning.evidence ? ` - ${warning.evidence}` : ''}</li>)}</ul>
              </details>
            </li>)}</ul>
          </details> : null}
        </div>
      </> : null}
    </div> : null}
  </section>;
}
