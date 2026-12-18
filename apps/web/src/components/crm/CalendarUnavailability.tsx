'use client';

import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { SUPPORTED_AGENCY_TIME_ZONES, type AgencyTimeZone } from '../../lib/agency-time';
import { workspaceFetch } from '../../lib/workspace-fetch';
import type { UnavailableBlock } from '../../lib/calendar-team';

export default function CalendarUnavailability({ blocks, timeZone, onChange }: {
  blocks: UnavailableBlock[]; timeZone: AgencyTimeZone; onChange: () => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [zone, setZone] = useState<AgencyTimeZone>(timeZone);
  const [weekly, setWeekly] = useState(false);
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(): Promise<void> {
    setBusy(true); setError('');
    try {
      await workspaceFetch('/api/calendar/availability', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start_local: start, end_local: end, time_zone: zone, weekly, repeat_until: weekly && until ? until : null }) });
      setStart(''); setEnd(''); setWeekly(false); setUntil(''); onChange();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unavailable period could not be saved.'); }
    finally { setBusy(false); }
  }
  async function remove(id: string): Promise<void> {
    if (!window.confirm('Remove this unavailable period and its repeats?')) return;
    setBusy(true); setError('');
    try {
      await workspaceFetch('/api/calendar/availability', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      onChange();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unavailable period could not be removed.'); }
    finally { setBusy(false); }
  }
  return <Dialog.Root open={open} onOpenChange={(value) => { if (!busy) { setOpen(value); setError(''); if (value) setZone(blocks[blocks.length - 1]?.time_zone ?? timeZone); } }}>
    <Dialog.Trigger className="crm-button w-full text-xs">Set unavailable</Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-cui-dark/40 backdrop-blur-sm" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%_-_2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-white p-5 shadow-panel">
        <Dialog.Title className="text-lg font-semibold">My unavailable time</Dialog.Title>
        <Dialog.Description className="mt-1 text-xs text-cui-muted">Appointments cannot be booked during these periods.</Dialog.Description>
        {error ? <p role="alert" className="mt-3 text-sm text-cui-danger">{error}</p> : null}
        <form className="mt-4 space-y-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label className="block text-xs font-semibold">Time zone<select className="crm-input mt-1" value={zone}
            onChange={(event) => { const selected = SUPPORTED_AGENCY_TIME_ZONES.find((item) => item === event.target.value); if (selected) setZone(selected); }}>
            {SUPPORTED_AGENCY_TIME_ZONES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold">Start<input className="crm-input mt-1" type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} required /></label>
            <label className="block text-xs font-semibold">End<input className="crm-input mt-1" type="datetime-local" value={end} onChange={(event) => setEnd(event.target.value)} required /></label>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={weekly} onChange={(event) => setWeekly(event.target.checked)} />Repeat weekly</label>
          {weekly ? <label className="block text-xs font-semibold">Repeat through (optional)<input className="crm-input mt-1" type="date" value={until} onChange={(event) => setUntil(event.target.value)} /></label> : null}
          <button type="submit" className="crm-button-primary" disabled={busy}>{busy ? 'Saving...' : 'Save unavailable time'}</button>
        </form>
        <section className="mt-5 border-t border-cui-border pt-4" aria-label="My unavailable periods">
          <h3 className="text-sm font-semibold">My unavailable periods</h3>
          {blocks.length ? <ul className="mt-2 space-y-2">{blocks.map((block) => <li key={block.id} className="flex items-start justify-between gap-2 rounded-lg bg-cui-light p-2 text-xs">
            <span>{block.start_local.slice(0, 16).replace('T', ' ')} – {block.end_local.slice(0, 16).replace('T', ' ')}<br />{block.time_zone}{block.weekly ? ` / Weekly${block.repeat_until ? ` through ${block.repeat_until}` : ''}` : ''}</span>
            <button type="button" className="font-semibold text-cui-danger underline" disabled={busy} onClick={() => void remove(block.id)}>Remove</button>
          </li>)}</ul> : <p className="mt-2 text-xs text-cui-muted">No unavailable periods.</p>}
        </section>
        <div className="mt-5 flex justify-end"><Dialog.Close className="crm-button" disabled={busy}>Close</Dialog.Close></div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
