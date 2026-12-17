'use client';

import { useEffect, useState } from 'react';
import { agencyInputToIso, type AgencyTimeZone } from '../../lib/agency-time';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { useUnsavedChanges } from '../../context/WorkspaceNavigationContext';
import { TaskDialogShell } from './TaskDialogs';

interface CheckinItem {
  id: string;
  checkpoint_date: string;
  purpose: string;
  status: 'open' | 'completed' | 'superseded';
  policy: { carrier: string | null; line_of_business: string | null; policy_number: string | null } | null;
}

export default function PolicyCheckinDialog({ taskId, timeZone, onClose, onSaved }: {
  taskId: string; timeZone: AgencyTimeZone; onClose: () => void; onSaved: () => Promise<void>;
}): JSX.Element {
  const [items, setItems] = useState<CheckinItem[] | null>(null);
  const [version, setVersion] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [outcome, setOutcome] = useState<'completed' | 'no_answer'>('completed');
  const [followUp, setFollowUp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { confirmDiscard, markSaved } = useUnsavedChanges(Boolean(notes.trim() || followUp));
  const close = (): void => { if (!busy && confirmDiscard()) onClose(); };
  useEffect(() => {
    let active = true;
    void workspaceFetch<{ updated_at: string; items: CheckinItem[] }>(`/api/tasks/policy-checkin?task_id=${encodeURIComponent(taskId)}`)
      .then((result) => {
        if (!active) return;
        setItems(result.items); setVersion(result.updated_at);
        setSelected(result.items.filter((item) => item.status === 'open').map((item) => item.id));
      }).catch((failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Check-in details could not load.'); });
    return () => { active = false; };
  }, [taskId]);
  const save = async (): Promise<void> => {
    const followUpIso = outcome === 'no_answer' ? agencyInputToIso(followUp, timeZone) : null;
    if (!selected.length || !notes.trim()) { setError('Select at least one checkpoint and enter a note.'); return; }
    if (outcome === 'no_answer' && !followUpIso) { setError('Choose a valid follow-up date and time.'); return; }
    setBusy(true); setError('');
    try {
      await workspaceFetch('/api/tasks/policy-checkin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task_id: taskId, expected_updated_at: version, item_ids: selected, outcome,
          notes: notes.trim(), ...(followUpIso ? { follow_up_at: followUpIso } : {}) }),
      });
      markSaved();
      await onSaved();
      onClose();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The check-in could not be saved.'); }
    finally { setBusy(false); }
  };
  return <TaskDialogShell title="Policy check-in" description="Record the outcome and notes for selected policy checkpoints."
    closeLabel="Close policy check-in" busy={busy} onClose={close}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {!items && !error ? <p className="text-sm text-cui-muted">Loading...</p> : null}
      {items ? <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">Policy checkpoints</legend>
        {items.map((item) => <label key={item.id} className="flex items-start gap-2 rounded border border-cui-border p-3 text-sm">
          <input type="checkbox" className="mt-1" disabled={busy || item.status !== 'open'} checked={selected.includes(item.id)}
            onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
          <span><span className="block font-semibold">{[item.policy?.carrier, item.policy?.line_of_business,
            item.policy?.policy_number ? `#${item.policy.policy_number}` : null].filter(Boolean).join(' ') || 'Policy'}</span>
            <span className="block">{item.purpose}</span>
            <span className="text-xs text-cui-muted">{item.checkpoint_date}{item.status !== 'open' ? ` · ${item.status}` : ''}</span></span>
        </label>)}
      </fieldset> : null}
      <label className="block text-xs font-semibold text-cui-muted">Outcome
        <select className="crm-input mt-1" value={outcome}
          onChange={(event) => setOutcome(event.target.value === 'no_answer' ? 'no_answer' : 'completed')}>
          <option value="completed">Completed</option><option value="no_answer">No answer</option>
        </select>
      </label>
      {outcome === 'no_answer' ? <label className="block text-xs font-semibold text-cui-muted">Follow-up ({timeZone})
        <input type="datetime-local" className="crm-input mt-1" required value={followUp} onChange={(event) => setFollowUp(event.target.value)} />
      </label> : null}
      <label className="block text-xs font-semibold text-cui-muted">Notes
        <textarea className="crm-input mt-1 min-h-24" required maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </label>
      {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
      <div className="flex justify-end gap-2"><button type="button" className="crm-button" disabled={busy} onClick={close}>Cancel</button>
        <button className="crm-button-primary" disabled={busy || !items || !selected.length || !version}>{busy ? 'Saving...' : 'Save check-in'}</button>
      </div>
    </form>
  </TaskDialogShell>;
}
