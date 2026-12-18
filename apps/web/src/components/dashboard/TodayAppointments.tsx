'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { addAgencyDays, isAgencyTimeZone, type AgencyTimeZone } from '../../lib/agency-time';
import { calendarDate } from '../../lib/calendar-event';
import type { CalendarTeam } from '../../lib/calendar-team';
import { CRM_COLORS } from '../../lib/crm-colors';
import { workspaceFetch, workspacePages } from '../../lib/workspace-fetch';

interface TodayEvent {
  id: string;
  user_id: string;
  subject: string;
  event_time: string | null;
  all_day: boolean;
}

function eventTime(event: TodayEvent): string {
  if (event.all_day) return 'All day';
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(event.event_time ?? '');
  if (!match) return 'Time unavailable';
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

export default function TodayAppointments({ agent, onReady }: { agent: string; onReady: () => void }): JSX.Element {
  const [scope, setScope] = useState<'mine' | 'team'>('mine');
  const [team, setTeam] = useState<CalendarTeam | null>(null);
  const [timeZone, setTimeZone] = useState<AgencyTimeZone | null>(null);
  const [events, setEvents] = useState<TodayEvent[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const today = timeZone ? calendarDate(new Date(now), timeZone) : null;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    const refresh = (): void => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now());
        setRevision((value) => value + 1);
      }
    };
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);

  useEffect(() => {
    let active = true;
    setError(''); setTeam(null); setTimeZone(null); setEvents(null);
    void Promise.all([
      workspaceFetch<CalendarTeam>('/api/calendar/team'),
      workspaceFetch<{ time_zone: unknown }>('/api/agency/time-zone'),
    ]).then(([roster, agency]) => {
      if (!isAgencyTimeZone(agency.time_zone) || !roster.current_user_id || !Array.isArray(roster.agents)) {
        throw new Error('Appointment settings could not be verified.');
      }
      if (active) { setTeam(roster); setTimeZone(agency.time_zone); }
    }).catch((failure: unknown) => {
      if (active) { setError(failure instanceof Error ? failure.message : 'Appointments could not be loaded.'); onReady(); }
    });
    return () => { active = false; };
  }, [revision, onReady]);

  useEffect(() => {
    if (!today || !timeZone) return;
    let active = true;
    setEvents(null); setError('');
    const query = new URLSearchParams({ status: 'scheduled', order: 'asc', start: today, end: addAgencyDays(today, 1, timeZone) });
    void workspacePages<TodayEvent>(`/api/events?${query}`, 200, 'offset')
      .then((rows) => { if (active) setEvents(rows); })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : 'Appointments could not be loaded.');
      }).finally(() => { if (active) onReady(); });
    return () => { active = false; };
  }, [today, timeZone, onReady]);

  const agents = new Map(team?.agents.map((agent) => [agent.user_id, agent]) ?? []);
  const selectedAgent = agent === 'self' ? team?.current_user_id : agent;
  const visible = (events ?? []).filter((event) => scope === 'team' || event.user_id === selectedAgent)
    .sort((a, b) => Number(b.all_day) - Number(a.all_day) || (a.event_time ?? '99:99').localeCompare(b.event_time ?? '99:99'));

  return <section aria-labelledby="attention-appointments" className="min-w-0">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 id="attention-appointments" className="text-sm font-semibold text-cui-dark">Today&apos;s Appointments</h3>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="text-xs font-semibold text-cui-primary-strong hover:underline" onClick={() => { setNow(Date.now()); setRevision((value) => value + 1); }}>Refresh</button>
        <Link href="/scheduler" className="text-xs font-semibold text-cui-primary-strong hover:underline">Open calendar</Link>
      </div>
    </div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Appointment view" className="flex gap-2">
          <button type="button" className={`${scope === 'mine' ? 'crm-button-primary' : 'crm-button'} text-xs`} aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>{agent === 'self' ? 'Mine' : 'Selected agent'}</button>
          <button type="button" className={`${scope === 'team' ? 'crm-button-primary' : 'crm-button'} text-xs`} aria-pressed={scope === 'team'} onClick={() => setScope('team')}>Team</button>
        </div>
        {events && !error ? <span className="text-xs font-semibold text-cui-muted">{visible.length} scheduled</span> : null}
      </div>
      {error ? <p role="alert" className="text-sm text-cui-danger">{error}{' '}
        <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button></p>
        : !events || !team ? <p role="status" className="text-sm text-cui-muted">Loading appointments…</p>
        : visible.length ? <ul className="max-h-80 space-y-2 overflow-y-auto">
          {visible.map((event) => <li key={event.id}>
            <Link href={{ pathname: '/scheduler', query: { event: event.id } }}
              className="block rounded-xl border-l-[3px] bg-cui-light/60 p-3 hover:bg-cui-light"
              style={{ borderLeftColor: agents.get(event.user_id)?.color ?? CRM_COLORS.primary }}>
              <span className="flex items-center gap-1 text-xs text-cui-muted"><CalendarClock size={13} aria-hidden />{eventTime(event)}</span>
              <span className="mt-1 block break-words text-sm font-semibold text-cui-text">{event.subject}</span>
              {scope === 'team' && <span className="mt-1 block text-xs text-cui-muted">{agents.get(event.user_id)?.name ?? 'Unknown agent'}</span>}
            </Link>
          </li>)}
        </ul> : <p className="text-sm text-cui-muted">{scope === 'team' ? 'No team appointments today.' : agent === 'self'
          ? 'No personal appointments today.' : 'No appointments for this agent today.'}</p>}
  </section>;
}
