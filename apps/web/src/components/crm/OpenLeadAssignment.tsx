'use client';

import { useEffect, useRef, useState } from 'react';
import { formatArizonaDateTime } from '../../lib/arizona-time';
import { workspaceFetch } from '../../lib/workspace-fetch';

interface Collaboration {
  lead: { id: string; full_name: string; agent_user_id: string | null; revision: number };
  members: Array<{ user_id: string; email: string; team_name: string | null }>;
  notes: Array<{ id: string; content: string; author_name: string | null; created_at: string }>;
  appointments: Array<{ id: string; subject: string; event_date: string; event_time: string | null; status: string }>;
}

function AssignmentDialog({ id, name, onClose, onAssigned }: {
  id: string; name: string; onClose: () => void; onAssigned?: () => void;
}): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Collaboration | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    void workspaceFetch<Collaboration>(`/api/leads/${id}/collaboration`, { signal: controller.signal })
      .then((result) => { setData(result); setSelected(result.lead.agent_user_id ?? ''); })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not load this lead.');
      });
    return () => controller.abort();
  }, [id]);

  const assign = async (): Promise<void> => {
    if (!data || !selected || busy) return;
    setBusy(true); setError('');
    try {
      await workspaceFetch(`/api/leads/${id}/collaboration`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: selected, revision: data.lead.revision }) });
      onAssigned?.();
      dialog.current?.close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not assign this lead.');
    } finally { setBusy(false); }
  };
  return <dialog ref={dialog} onClose={onClose} onCancel={(event) => { if (busy) event.preventDefault(); }}
    aria-labelledby="open-lead-assignment-title" className="max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl overflow-auto rounded-lg border border-cui-border bg-cui-panel p-5 text-cui-text shadow-xl backdrop:bg-black/50"
    onClick={(event) => event.stopPropagation()}>
    <h2 id="open-lead-assignment-title" className="text-lg font-semibold">{name}</h2>
    {error ? <p role="alert" className="mt-3 text-sm text-cui-danger">{error}</p> : null}
    {!data && !error ? <p role="status" className="mt-3 text-sm">Loading...</p> : null}
    {data ? <div className="mt-4 space-y-5">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void assign(); }}>
        <label className="min-w-0 flex-1 text-sm font-medium">Assigned agent
          <select className="crm-input mt-1 w-full" value={selected} disabled={busy} onChange={(event) => setSelected(event.target.value)}>
            <option value="">Unassigned</option>
            {data.lead.agent_user_id && !data.members.some((member) => member.user_id === data.lead.agent_user_id)
              ? <option value={data.lead.agent_user_id}>Current agent (inactive or unavailable)</option> : null}
            {data.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.team_name || member.email}</option>)}
          </select>
        </label>
        <button type="submit" className="crm-button crm-button-primary" disabled={busy || !selected || selected === data.lead.agent_user_id}>
          {busy ? 'Assigning...' : 'Assign'}
        </button>
      </form>
      <section><h3 className="font-semibold">Notes</h3>
        {data.notes.length ? <ul className="mt-2 space-y-3">{data.notes.map((note) => <li key={note.id} className="rounded border border-cui-border p-3 text-sm">
          <p className="whitespace-pre-wrap">{note.content}</p>
          <p className="mt-1 text-xs text-cui-muted">{note.author_name || 'Team'} · {formatArizonaDateTime(note.created_at)}</p>
        </li>)}</ul> : <p className="mt-1 text-sm text-cui-muted">No notes.</p>}
      </section>
      <section><h3 className="font-semibold">Appointments</h3>
        {data.appointments.length ? <ul className="mt-2 space-y-2">{data.appointments.map((event) => <li key={event.id} className="rounded border border-cui-border p-3 text-sm">
          <p>{event.subject}</p><p className="text-xs text-cui-muted">{event.event_date}{event.event_time ? ` ${event.event_time.slice(0, 5)}` : ''} · {event.status}</p>
        </li>)}</ul> : <p className="mt-1 text-sm text-cui-muted">No appointments.</p>}
      </section>
    </div> : null}
    <div className="mt-5 flex justify-end"><button type="button" className="crm-button" disabled={busy} onClick={() => dialog.current?.close()}>Close</button></div>
  </dialog>;
}

export default function OpenLeadAssignment({ id, name, onAssigned }: {
  id: string; name: string; onAssigned?: () => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return <span onClick={(event) => event.stopPropagation()}>
    <button type="button" className="crm-button" aria-label={`Assign ${name}`} onClick={() => setOpen(true)}>Assign</button>
    {open ? <AssignmentDialog id={id} name={name} onAssigned={onAssigned} onClose={() => setOpen(false)} /> : null}
  </span>;
}
