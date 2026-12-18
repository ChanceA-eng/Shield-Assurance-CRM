'use client';

import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import timeGridPlugin from '@fullcalendar/timegrid';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EventDropArg, EventInput } from '@fullcalendar/core';
import type { DateClickArg } from '@fullcalendar/interaction';
import SectionLayout from '../../components/crm/SectionLayout';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import RecordPicker from '../../components/crm/RecordPicker';
import { workspaceFetch, workspacePages } from '../../lib/workspace-fetch';
import { calendarDate } from '../../lib/calendar-event';
import { DEFAULT_AGENCY_TIME_ZONE, addAgencyDays, agencyDateTimeInput, agencyInputToIso, formatAgencyDateTime, type AgencyTimeZone } from '../../lib/agency-time';
import { useAgencyTimeZone } from '../../hooks/useAgencyTimeZone';
import type { Route } from 'next';
import * as Dialog from '@radix-ui/react-dialog';
import { useNotifications } from '../../context/NotificationContext';
import { sendAppointmentConfirmation } from '../../lib/appointment-confirmation-client';
import AppointmentMeetingFields, { DEFAULT_APPOINTMENT_MEETING, type AppointmentMeeting } from '../../components/crm/AppointmentMeetingFields';
import { useStaffAccess, useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import { canAccessTeamPage } from '../../lib/team-page-access';
import { staffRecordScope } from '../../lib/staff-records';
import { CRM_COLORS } from '../../lib/crm-colors';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, List, Plus, RefreshCw, Search, Users, X } from 'lucide-react';
import { calendarInitials, calendarTextColor, type CalendarAgent, type CalendarAvailability, type CalendarChange, type CalendarTeam } from '../../lib/calendar-team';
import Avatar from '../../components/crm/Avatar';
import CalendarUnavailability from '../../components/crm/CalendarUnavailability';
import { useGoogleConflictWarning } from '../../components/crm/GoogleConflictWarning';
import { saveCalendarAppointment } from '../../lib/calendar-appointment-client';

interface CalendarEvent {
  user_id: string;
  id: string; subject: string; title?: string; description: string | null;
  event_date: string; event_time: string | null; all_day: boolean;
  status: 'scheduled' | 'completed' | 'cancelled'; related_type: string | null; related_id: string | null;
  client_id?: string | null; updated_at?: string; time_zone?: AgencyTimeZone;
  meeting_type?: AppointmentMeeting['meeting_type']; duration_minutes?: number; location?: string;
  google_meet_url?: string | null; sync_status?: string; sync_error?: string | null;
  zoom_join_url?: string | null;
  zoom_meeting_id?: string | null; zoom_create_attempted_at?: string | null; revision?: number;
}
interface DayTask { id: string; subject: string; due_date: string | null; related_href?: string | null }
interface EventForm extends AppointmentMeeting { id: string; title: string; description: string; event_date: string; event_time: string; all_day: boolean; related_type: '' | 'lead' | 'client'; related_id: string }
const inputClass = 'crm-input';
const buttonClass = 'crm-button-primary';

function newForm(timeZone: AgencyTimeZone): EventForm {
  return { ...DEFAULT_APPOINTMENT_MEETING, id: crypto.randomUUID(), title: '', description: '', event_date: calendarDate(new Date(), timeZone), event_time: '09:00', all_day: false, related_type: '', related_id: '' };
}

function Scheduler(): JSX.Element {
  const access = useStaffAccess();
  const full = useStaffWorkspace() === 'full';
  const canEdit = true;
  const canViewTasks = full || canAccessTeamPage(access, '/tasks');
  const canSend = true;
  const canViewLeads = full || staffRecordScope(access, 'leads') !== null;
  const canViewAccounts = full || staffRecordScope(access, 'accounts') !== null;
  const agency = useAgencyTimeZone();
  const timeZone = agency.timeZone ?? DEFAULT_AGENCY_TIME_ZONE;
  const params = useSearchParams();
  const list = params.get('view') === 'list';
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [tasks, setTasks] = useState<DayTask[]>([]);
  const [team, setTeam] = useState<CalendarTeam | null>(null);
  const [hiddenAgents, setHiddenAgents] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [calendarTitle, setCalendarTitle] = useState('');
  const [changeNote, setChangeNote] = useState('');
  const [history, setHistory] = useState<CalendarChange[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [changeRequest, setChangeRequest] = useState<{ event: CalendarEvent; changes: Record<string, unknown>; title: string } | null>(null);
  const [myColor, setMyColor] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [form, setForm] = useState<EventForm | null>(null);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [status, setStatus] = useState('all');
  const [calendarView, setCalendarView] = useState('dayGridMonth');
  const [allHours, setAllHours] = useState(false);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const [availability, setAvailability] = useState<CalendarAvailability>({ blocks: [], intervals: [] });
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityVersion, setAvailabilityVersion] = useState(0);
  const [confirmEmail, setConfirmEmail] = useState(true), [pendingConfirmation, setPendingConfirmation] = useState<{ id: string; conversation: string } | null>(null);
  const [notice, setNotice] = useState('');
  const calendar = useRef<FullCalendar>(null);
  const openedLink = useRef<string | null>(null);
  const eventParam = params.get('event');
  const { refresh: refreshNotifications } = useNotifications();
  const googleConflict = useGoogleConflictWarning();
  useEffect(() => {
    if (agency.error) setError(agency.error);
  }, [agency.error]);
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const [rows, dayTasks, roster] = await Promise.all([
        workspacePages<CalendarEvent>('/api/events?status=all&order=asc', 200, 'offset'),
        canViewTasks ? workspaceFetch<DayTask[]>('/api/tasks?status=open&due=today&sort=due_asc&include=related&limit=5') : Promise.resolve([]),
        workspaceFetch<CalendarTeam>('/api/calendar/team'),
      ]);
      setEvents(rows); setTasks(dayTasks); setTeam(roster); setError('');
      setMyColor(roster.agents.find((agent) => agent.user_id === roster.current_user_id)?.color ?? '');
      setAvailabilityVersion((version) => version + 1);
      setLoadError(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load calendar.');
      setLoadError(true);
    }
    finally { setLoading(false); }
  }, [canViewTasks]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!list) return;
    const today = calendarDate(new Date(), timeZone);
    setRange({ start: addAgencyDays(today, -7, timeZone), end: addAgencyDays(today, 35, timeZone) });
  }, [list, timeZone]);
  useEffect(() => {
    if (!range || !agency.timeZone) return;
    const start = agencyInputToIso(`${range.start}T00:00`, agency.timeZone);
    const end = agencyInputToIso(`${range.end}T00:00`, agency.timeZone);
    if (!start || !end) { setAvailabilityError('The calendar range is invalid.'); return; }
    let active = true;
    setAvailabilityLoading(true);
    setAvailabilityError('');
    setAvailability((current) => ({ ...current, intervals: [] }));
    const query = new URLSearchParams({ start, end });
    void workspaceFetch<CalendarAvailability>(`/api/calendar/availability?${query}`)
      .then((result) => { if (active) { setAvailability(result); setAvailabilityError(''); } })
      .catch((failure: unknown) => { if (active) setAvailabilityError(failure instanceof Error ? failure.message : 'Availability could not be loaded.'); })
      .finally(() => { if (active) setAvailabilityLoading(false); });
    return () => { active = false; };
  }, [range, agency.timeZone, availabilityVersion]);
  const open = useCallback((event: CalendarEvent): void => {
    setEditing(event);
    setChangeNote('');
    setConfirmEmail(true);
    setForm({
      id: event.id, title: event.title || event.subject, description: event.description || '',
      event_date: event.event_date.slice(0, 10), event_time: event.event_time?.slice(0, 5) || '09:00', all_day: event.all_day,
      related_type: event.related_type === 'lead' ? 'lead' : event.related_type === 'client' || event.client_id ? 'client' : '',
      related_id: event.related_type === 'lead' ? event.related_id || '' : event.client_id || event.related_id || '',
      meeting_type: event.meeting_type ?? 'phone', duration_minutes: event.duration_minutes ?? 30, location: event.location ?? '',
    });
  }, []);
  useEffect(() => {
    if (!editing) { setHistory([]); return; }
    let active = true;
    setHistoryLoading(true); setHistoryError(''); setHistory([]);
    void workspaceFetch<CalendarChange[]>(`/api/events/${editing.id}/history`)
      .then((rows) => { if (active) setHistory(rows); })
      .catch((failure: unknown) => { if (active) setHistoryError(failure instanceof Error ? failure.message : 'Change history could not be loaded.'); })
      .finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [editing]);
  useEffect(() => {
    const id = eventParam;
    if (!id) { openedLink.current = null; return; }
    if (loading || openedLink.current === id) return;
    const event = events.find((row) => row.id === id);
    if (event) { openedLink.current = id; open(event); calendar.current?.getApi().gotoDate(event.event_date); }
    else if (!error) { openedLink.current = id; setError('This appointment was not found. Refresh the calendar or return to Tasks.'); }
  }, [eventParam, loading, events, error, open]);
  const agents = useMemo(() => new Map(team?.agents.map((agent) => [agent.user_id, agent]) ?? []), [team]);
  const visible = useMemo(() => events.filter((event) => (status === 'all' || event.status === status)
    && !hiddenAgents.includes(event.user_id)
    && `${event.subject} ${event.description ?? ''} ${agents.get(event.user_id)?.name ?? ''}`.toLowerCase().includes(search.trim().toLowerCase())),
  [events, status, hiddenAgents, search, agents]);
  const today = calendarDate(new Date(), timeZone);
  const todayEvents = visible.filter((event) => event.event_date.slice(0, 10) === today && event.status === 'scheduled')
    .sort((a, b) => (a.event_time ?? '').localeCompare(b.event_time ?? ''));
  const calendarEvents: EventInput[] = visible.map((event) => {
    const start = event.all_day ? event.event_date.slice(0, 10) : `${event.event_date.slice(0, 10)}T${event.event_time?.slice(0, 5) || '09:00'}`;
    const color = agents.get(event.user_id)?.color ?? CRM_COLORS.primary;
    return { id: event.id, title: `${event.status === 'cancelled' ? 'Cancelled: ' : ''}${event.title || event.subject}`, start,
      end: event.all_day ? undefined : new Date(Date.parse(`${start}Z`) + (event.duration_minutes ?? 30) * 60000).toISOString().slice(0, 19),
      allDay: event.all_day, backgroundColor: color, borderColor: color, textColor: calendarTextColor(color),
      classNames: event.status === 'cancelled' ? ['opacity-50', 'line-through'] : event.status === 'completed' ? ['opacity-70'] : [],
      startEditable: event.status === 'scheduled' };
  });
  const busyEvents: EventInput[] = availability.intervals.filter((interval) => interval.source === 'crm' && !hiddenAgents.includes(interval.user_id))
    .map((interval) => ({ id: interval.id, title: 'Unavailable', start: agencyDateTimeInput(interval.start, timeZone),
      end: agencyDateTimeInput(interval.end, timeZone), display: 'block', editable: false, classNames: ['crm-unavailable-event'],
      backgroundColor: CRM_COLORS.secondary, borderColor: CRM_COLORS.muted, textColor: CRM_COLORS.text, extendedProps: { busyOwner: interval.user_id } }));
  async function save(id: string, changes: Record<string, unknown>, create = false, original?: CalendarEvent): Promise<boolean> {
    if (!canEdit) { setError('Calendar editing permission is required.'); return false; }
    if (!agency.timeZone) { setError(agency.error ?? 'Agency time zone is still loading.'); return false; }
    setBusy(true); setError('');
    try {
      const saved = await saveCalendarAppointment<CalendarEvent>(create ? 'POST' : 'PATCH',
        { ...changes, id,
          expected_updated_at: create ? undefined : (original ?? editing ?? events.find((event) => event.id === id))?.updated_at,
          expected_revision: create ? undefined : (original ?? editing ?? events.find((event) => event.id === id))?.revision }, googleConflict.confirm);
      await load(); await refreshNotifications();
      const old = events.find((event) => event.id === id);
      const relatedType = saved.related_type ?? changes.related_type ?? old?.related_type;
      const relatedId = saved.related_id ?? changes.related_id ?? old?.related_id;
      const notify = create || changes.event_date !== undefined || changes.event_time !== undefined || changes.status === 'cancelled'
        || changes.meeting_type !== undefined || changes.location !== undefined || changes.duration_minutes !== undefined;
      if (notify && canSend && confirmEmail && (relatedType === 'lead' || relatedType === 'client') && typeof relatedId === 'string') {
        const pending = { id, conversation: `${relatedType}:${relatedId}` };
        setPendingConfirmation(pending);
        try { const sent = await sendAppointmentConfirmation(id, pending.conversation); setPendingConfirmation(null); setNotice(sent.message); }
        catch (failure) { setError(`Appointment saved. ${failure instanceof Error ? failure.message : 'Confirmation could not be sent.'}`); }
      }
      if (saved.sync_status === 'failed' || saved.sync_status === 'pending') setError(saved.sync_error || 'Appointment saved. Calendar update is pending; retry before sending confirmation.');
      return true;
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save appointment.'); return false; }
    finally { setBusy(false); }
  }
  async function retrySync(id: string, recovery?: CalendarEvent): Promise<void> {
    if (recovery && !window.confirm('Only continue after checking your connected Zoom account and confirming this appointment has no Zoom meeting. The CRM will check again before creating a replacement.')) return;
    setBusy(true); setError('');
    try {
      const saved = await workspaceFetch<CalendarEvent>(`/api/events/${encodeURIComponent(id)}/sync`, { method: 'POST',
        ...(recovery ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm_zoom_not_created: true, expected_revision: recovery.revision }) } : {}),
      });
      await load();
      if (saved.sync_status === 'failed' || saved.sync_status === 'pending') setError(saved.sync_error || 'Appointment sync is not complete. Retry sync.');
      else setNotice('Calendar updated.');
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Calendar sync failed. Try again.'); }
    finally { setBusy(false); }
  }
  function dateClick(arg: DateClickArg): void {
    if (!agency.timeZone) { setError(agency.error ?? 'Agency time zone is still loading.'); return; }
    setEditing(null); setChangeNote(''); setError('');
    setForm({ ...newForm(agency.timeZone), event_date: arg.dateStr.slice(0, 10), event_time: arg.dateStr.slice(11, 16) || '09:00', all_day: arg.allDay });
  }
  function drop(arg: EventDropArg): void {
    // UTC mode preserves the agency wall-clock fields without browser-zone conversion.
    const start = arg.event.start;
    if (!start) { arg.revert(); setError('The new appointment time is invalid.'); return; }
    const event = events.find((row) => row.id === arg.event.id);
    const changes = { event_date: start.toISOString().slice(0, 10), event_time: arg.event.allDay ? null : start.toISOString().slice(11, 16), all_day: arg.event.allDay };
    arg.revert();
    if (!event || event.status !== 'scheduled') { setError('Only scheduled appointments can be rescheduled.'); return; }
    requestChange(event, changes, 'Reschedule appointment');
  }
  function requestChange(event: CalendarEvent, changes: Record<string, unknown>, title: string): void {
    setChangeNote(''); setError(''); setChangeRequest({ event, changes, title });
  }
  async function saveColor(): Promise<void> {
    setBusy(true); setError('');
    try {
      await workspaceFetch('/api/calendar/team', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ color: myColor }) });
      await load(); setNotice('Your calendar color was saved.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Calendar color could not be saved.'); }
    finally { setBusy(false); }
  }
  return <SectionLayout title="Calendar & Events">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <span className="rounded-2xl bg-cui-primary/10 p-3 text-cui-primary-strong"><CalendarDays size={25} strokeWidth={1.5} aria-hidden /></span>
        <div><h2 className="text-2xl font-semibold tracking-tight text-cui-text">Agency calendar</h2><p className="mt-1 flex items-center gap-1.5 text-xs text-cui-muted"><Users size={13} aria-hidden />Shared appointments<span aria-hidden> / </span>{timeZone}</p></div>
      </div>
      <button className={`${buttonClass} !rounded-xl`} disabled={!agency.timeZone || loading || loadError || busy} onClick={() => { setEditing(null); setChangeNote(''); setError(''); setForm(newForm(timeZone)); }}><Plus size={16} aria-hidden />New Event</button>
    </div>
    {error ? <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded border border-cui-danger/30 bg-cui-danger/10 p-3 text-sm text-cui-text">{error}<button disabled={loading || busy} onClick={() => void load()} className="font-semibold underline">Refresh calendar</button></div> : null}
    {notice ? <p role="status" className="mb-3 text-sm text-cui-success">{notice}</p> : null}
    {availabilityLoading ? <p role="status" className="mb-3 text-sm text-cui-muted">Checking availability...</p> : null}
    {availabilityError ? <div role="alert" className="mb-3 text-sm text-cui-danger">
      {availabilityError}
      {' '}<button className="font-semibold underline" onClick={() => setAvailabilityVersion((version) => version + 1)}>Retry availability</button>
    </div> : null}
    {pendingConfirmation ? <button type="button" disabled={busy} className="mb-3 text-sm font-semibold text-cui-primary underline" onClick={() => {
      setBusy(true); setError('');
      void sendAppointmentConfirmation(pendingConfirmation.id, pendingConfirmation.conversation)
        .then((result) => { setPendingConfirmation(null); setNotice(result.message); })
        .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Confirmation could not be sent.'))
        .finally(() => setBusy(false));
    }}>Retry appointment confirmation</button> : null}
    {loading ? <div role="status" aria-label="Loading calendar" className="mb-3 h-2 rounded bg-cui-light" /> : null}
    <div className="grid items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="space-y-5 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto" aria-label="Calendar sidebar">
        <Card className="!rounded-2xl">
          <CardBody className="space-y-4">
            <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Team calendars</h3><span className="rounded-full bg-cui-light px-2 py-0.5 text-xs text-cui-muted">{team?.agents.length ?? 0}</span></div>
            <div className="flex gap-3 text-xs font-semibold"><button className="text-cui-primary-strong hover:underline" onClick={() => setHiddenAgents([])}>Show all</button><button className="text-cui-muted hover:underline" onClick={() => setHiddenAgents(team?.agents.filter((agent) => agent.user_id !== team.current_user_id).map((agent) => agent.user_id) ?? [])}>Only me</button></div>
            <div className="max-h-80 space-y-1 overflow-y-auto">
              {team?.agents.map((agent) => <label key={agent.user_id} className={`flex cursor-pointer items-center gap-2.5 rounded-xl p-2 transition hover:bg-cui-light ${hiddenAgents.includes(agent.user_id) ? 'opacity-50' : ''}`}>
                <input type="checkbox" className="h-4 w-4 rounded" style={{ accentColor: agent.color }} checked={!hiddenAgents.includes(agent.user_id)}
                  aria-label={`Show ${agent.name}'s calendar`} onChange={(event) => setHiddenAgents((current) => event.target.checked ? current.filter((id) => id !== agent.user_id) : [...current, agent.user_id])} />
                <AgentAvatar agent={agent} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{agent.name}{agent.user_id === team.current_user_id ? <span className="ml-1 text-xs text-cui-muted">(you)</span> : null}{!agent.active ? <span className="block text-xs text-cui-muted">Inactive</span> : null}</span>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: agent.color }} aria-hidden />
              </label>)}
              {loading && !team ? <p className="text-xs text-cui-muted">Loading agents...</p> : null}
            </div>
            {team ? <div className="border-t border-cui-border pt-4">
              <label className="flex items-center justify-between text-xs font-semibold">My calendar color<input aria-label="My calendar color" type="color" value={myColor || '#087ca1'} disabled={busy} onChange={(event) => setMyColor(event.target.value)} className="h-8 w-10 cursor-pointer rounded border border-cui-border bg-white p-1" /></label>
              {myColor && myColor !== agents.get(team.current_user_id)?.color ? <button disabled={busy} className="crm-button mt-3 w-full" onClick={() => void saveColor()}>Save color</button> : null}
            </div> : null}
            <CalendarUnavailability blocks={availability.blocks} timeZone={timeZone} onChange={() => setAvailabilityVersion((version) => version + 1)} />
            <Link href="/account?tab=integrations" className="crm-button w-full text-xs">Connect calendar</Link>
          </CardBody>
        </Card>
        <Card className="!rounded-2xl"><CardBody>
          <div className="mb-4 flex items-center justify-between"><h3 className="text-sm font-semibold">Today</h3><span className="rounded-full bg-cui-primary/10 px-2 py-0.5 text-xs font-semibold text-cui-primary-strong">{todayEvents.length}</span></div>
          <div className="space-y-3">{todayEvents.map((event) => <button key={event.id} onClick={() => open(event)} className="block w-full rounded-xl bg-cui-light/60 p-3 text-left transition hover:bg-cui-light" style={{ borderLeft: `3px solid ${agents.get(event.user_id)?.color ?? CRM_COLORS.primary}` }}>
            <span className="flex items-center gap-1 text-[11px] text-cui-muted"><Clock3 size={12} aria-hidden />{event.all_day ? 'All day' : event.event_time?.slice(0, 5)}</span>
            <span className="mt-1 block text-sm font-semibold">{event.title || event.subject}</span><span className="mt-1 block text-xs text-cui-muted">{agents.get(event.user_id)?.name}</span>
          </button>)}
          {!loading && !loadError && !todayEvents.length ? <p className="py-3 text-xs text-cui-muted">No appointments today.</p> : null}</div>
        </CardBody></Card>
        {canViewTasks ? <details className="rounded-2xl border border-cui-border bg-white p-4 text-sm">
          <summary className="cursor-pointer font-semibold">Tasks due today or overdue</summary>
          <div className="mt-4 space-y-3">{tasks.slice(0, 5).map((task) => <div key={task.id}><Link href={(task.related_href || '/tasks') as Route} className="text-xs font-semibold text-cui-primary-strong">{task.subject}</Link><p className="mt-1 text-[11px] text-cui-muted">{formatAgencyDateTime(task.due_date, timeZone)}</p></div>)}
            {!loading && !loadError && !tasks.length ? <p className="text-xs text-cui-muted">No open tasks due today.</p> : null}
            <Link href="/tasks" className="inline-block text-xs font-semibold text-cui-primary-strong">Open Tasks</Link>
          </div>
        </details> : null}
      </aside>
      <Card className="min-w-0 overflow-hidden !rounded-2xl">
        <CardBody className="!p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cui-border p-4 sm:px-5">
            <nav aria-label="Calendar display" className="crm-tabs !shadow-none">
              <Link href="/scheduler" aria-current={!list ? 'page' : undefined} className="crm-tab gap-2"><CalendarDays size={15} aria-hidden />Calendar view</Link>
              <Link href="/scheduler?view=list" aria-current={list ? 'page' : undefined} className="crm-tab gap-2"><List size={15} aria-hidden />List view</Link>
            </nav>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Show" id="event-status" className="crm-input !w-auto !rounded-xl text-xs" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All appointments</option><option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select>
              <button aria-label="Refresh appointments" title="Refresh appointments" disabled={loading || busy} className="crm-button !rounded-xl" onClick={() => void load()}><RefreshCw size={15} aria-hidden /></button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
            <label className="flex min-w-0 max-w-sm flex-1 items-center gap-2 rounded-xl bg-cui-light/70 px-3 text-cui-muted"><Search size={16} aria-hidden /><span className="sr-only">Search appointments</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search appointments or agents" className="min-w-0 flex-1 bg-transparent py-2.5 text-sm text-cui-text outline-none" /></label>
            <span className="flex items-center gap-1.5 text-xs text-cui-muted"><span className="h-3 w-3 rounded-sm border border-dashed border-cui-muted bg-cui-light" />Unavailable</span>
            <label className="flex items-center gap-2 text-xs text-cui-muted"><input type="checkbox" checked={confirmEmail} onChange={(event) => setConfirmEmail(event.target.checked)} />Email contacts about cancellations and reschedules</label>
          </div>
          {!list ? <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-5 sm:px-5">
            <div className="flex flex-wrap items-center gap-2"><button aria-label="Previous period" className="crm-button !min-h-8 !p-1.5" onClick={() => calendar.current?.getApi().prev()}><ChevronLeft size={17} aria-hidden /></button><button aria-label="Next period" className="crm-button !min-h-8 !p-1.5" onClick={() => calendar.current?.getApi().next()}><ChevronRight size={17} aria-hidden /></button><h3 className="ml-1 text-base font-semibold tracking-tight text-cui-dark sm:text-lg">{calendarTitle}</h3><button className="crm-button ml-1 !min-h-8 !py-1 text-xs" onClick={() => calendar.current?.getApi().today()}>Today</button></div>
            <div className="flex rounded-xl bg-cui-light p-1" aria-label="Calendar period">{[['dayGridMonth', 'Month'], ['timeGridWeek', 'Week'], ['timeGridDay', 'Day']].map(([value, label]) => <button key={value} aria-pressed={calendarView === value} onClick={() => calendar.current?.getApi().changeView(value)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-cui-primary ${calendarView === value ? 'bg-white text-cui-text shadow-sm' : 'text-cui-muted hover:text-cui-text'}`}>{label}</button>)}</div>
            {calendarView !== 'dayGridMonth' ? <button type="button" className="crm-button text-xs" aria-pressed={allHours} onClick={() => setAllHours((value) => !value)}>{allHours ? 'Show 4 AM–9 PM' : 'Show all hours'}</button> : null}
          </div> : null}
          <div className="crm-calendar crm-team-calendar px-3 pb-4 sm:px-5">
        {list ? <div className="space-y-3">
          {visible.map((event) => <article key={event.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cui-border bg-cui-light/30 p-4" style={{ borderLeft: `4px solid ${agents.get(event.user_id)?.color ?? CRM_COLORS.primary}` }}>
            <div className="flex min-w-0 items-center gap-3">
              {agents.get(event.user_id) ? <AgentAvatar agent={agents.get(event.user_id)!} /> : null}
              <div><button onClick={() => open(event)} className="text-left text-sm font-semibold text-cui-text hover:text-cui-primary-strong">{event.title || event.subject}</button><p className="mt-1 text-xs text-cui-muted">{event.event_date.slice(0, 10)} - {event.all_day ? 'All day' : `${event.event_time?.slice(0, 5)} ${timeZone}`} - {event.status}</p><p className="mt-1 text-xs text-cui-muted">{agents.get(event.user_id)?.name ?? 'Unassigned'}</p></div>
            </div>
            <div className="flex flex-wrap gap-2">
              {event.google_meet_url && event.status === 'scheduled' ? <a href={event.google_meet_url} target="_blank" rel="noreferrer" className="px-2 py-1.5 text-xs font-semibold text-cui-primary underline">Join Meet</a> : null}
              {event.zoom_join_url && event.status === 'scheduled' ? <a href={event.zoom_join_url} target="_blank" rel="noreferrer" className="px-2 py-1.5 text-xs font-semibold text-cui-primary underline">Join Zoom</a> : null}
              {canEdit && event.status !== 'cancelled' ? <button disabled={busy} onClick={() => requestChange(event, { status: event.status === 'completed' ? 'scheduled' : 'completed' }, event.status === 'completed' ? 'Reopen appointment' : 'Complete appointment')} className="crm-button">{event.status === 'completed' ? 'Reopen' : 'Complete'}</button> : null}
              {canEdit && event.status === 'scheduled' ? <>
                <button disabled={busy} onClick={() => open(event)} className="crm-button">Reschedule</button>
                <button disabled={busy} onClick={() => requestChange(event, { status: 'cancelled' }, 'Cancel appointment')} className="crm-button-danger">Cancel appointment</button>
              </> : null}
            </div>
            {event.sync_status === 'failed' || event.sync_status === 'pending' ? <p role="alert" className="w-full text-xs text-cui-danger">{event.sync_error || 'Calendar update pending.'}{' '}{canEdit ? <button disabled={busy} className="font-semibold underline" onClick={() => void retrySync(event.id)}>Retry calendar sync</button> : null}
              {canEdit && event.zoom_create_attempted_at && !event.zoom_meeting_id ? <button disabled={busy} className="ml-3 font-semibold underline" onClick={() => void retrySync(event.id, event)}>I checked Zoom: no meeting exists</button> : null}</p> : null}
          </article>)}
          {!loading && !loadError && !visible.length ? <p className="text-sm text-cui-muted">No appointments in this view.</p> : null}
        </div> : <FullCalendar ref={calendar} plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]} timeZone="UTC" initialView="dayGridMonth" height="max(660px, calc(100dvh - 260px))" headerToolbar={false}
          slotMinTime={allHours ? '00:00:00' : '04:00:00'} slotMaxTime={allHours ? '24:00:00' : '21:00:00'} scrollTime="04:00:00"
          datesSet={(arg) => { setCalendarView(arg.view.type); setCalendarTitle(arg.view.title);
            const next = { start: arg.startStr.slice(0, 10), end: arg.endStr.slice(0, 10) };
            setRange((current) => current?.start === next.start && current.end === next.end ? current : next); }} events={[...calendarEvents, ...busyEvents]}
          dayMaxEvents={3} fixedWeekCount={false} nowIndicator eventDisplay="block" displayEventTime
          eventTimeFormat={{ hour: 'numeric', minute: '2-digit', meridiem: 'short' }}
          eventContent={(arg) => {
            const event = visible.find((row) => row.id === arg.event.id);
            const busyOwner = typeof arg.event.extendedProps.busyOwner === 'string' ? arg.event.extendedProps.busyOwner : null;
            const ownerName = event ? agents.get(event.user_id)?.name : busyOwner ? agents.get(busyOwner)?.name : null;
            return <div className="min-w-0 px-1.5 py-0.5"><div className="flex items-center gap-1 text-[11px]">{busyOwner ? <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: agents.get(busyOwner)?.color ?? CRM_COLORS.primary }} /> : null}<span className="truncate font-semibold">{arg.timeText}</span>{ownerName ? <span className="truncate opacity-90">{ownerName}</span> : null}</div><div className="truncate text-xs font-semibold">{arg.event.title}</div></div>;
          }}
          editable={canEdit && !busy} eventDurationEditable={false} selectable={canEdit} dateClick={canEdit ? dateClick : undefined}
          eventClick={(arg) => { const event = events.find((row) => row.id === arg.event.id); if (event) open(event); }} eventDrop={drop} />}
          </div>
        </CardBody>
      </Card>
    </div>
    {googleConflict.warning}
    {form ? <Dialog.Root open onOpenChange={(opened) => { if (!opened && !busy) setForm(null); }}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-cui-dark/40 backdrop-blur-sm" /><Dialog.Content onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }} onPointerDownOutside={(event) => event.preventDefault()} className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%_-_2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-white p-6 shadow-panel">
      <div className="mb-2 flex items-center justify-between"><Dialog.Title className="text-xl font-semibold tracking-tight">{editing ? 'Edit Event' : 'New Event'}</Dialog.Title><Dialog.Close disabled={busy} className="crm-button !p-1.5" aria-label="Close event"><X size={17} aria-hidden /></Dialog.Close></div>
      <Dialog.Description className="mb-4 text-xs text-cui-muted">{editing ? `${agents.get(editing.user_id)?.name ?? 'Agent'} / ${editing.time_zone ?? timeZone}` : timeZone}</Dialog.Description>
      {editing?.google_meet_url && editing.status === 'scheduled' ? <a href={editing.google_meet_url} target="_blank" rel="noreferrer" className="crm-button mb-4">Join Meet</a> : null}
      {editing?.zoom_join_url && editing.status === 'scheduled' ? <a href={editing.zoom_join_url} target="_blank" rel="noreferrer" className="crm-button mb-4">Join Zoom</a> : null}
      {error ? <p role="alert" className="mb-3 rounded bg-cui-danger/10 p-2 text-sm text-cui-text">{error}</p> : null}
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save(form.id, { subject: form.title, title: form.title, description: form.description, event_date: form.event_date, event_time: form.all_day ? null : form.event_time, all_day: form.all_day,
        ...(!editing ? { related_type: form.related_type || null, related_id: form.related_id || null, client_id: form.related_type === 'client' ? form.related_id : null } : {}),
        meeting_type: form.meeting_type, duration_minutes: form.duration_minutes, location: form.location, ...(editing ? { change_note: changeNote.trim() } : {}) }, !editing).then((ok) => { if (ok) setForm(null); }); }}>
        <fieldset disabled={busy || editing?.status === 'cancelled'} className="space-y-3">
        <label className="block text-sm font-semibold">Event title<input autoFocus required maxLength={240} className={`${inputClass} mt-1 font-normal`} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
        <label className="block text-sm font-semibold">Description<textarea className={`${inputClass} mt-1 font-normal`} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
        <label className="block text-sm font-semibold">Date<input required type="date" className={`${inputClass} mt-1 font-normal`} value={form.event_date} onChange={(event) => setForm({ ...form, event_date: event.target.value })} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.all_day} onChange={(event) => setForm({ ...form, all_day: event.target.checked, meeting_type: event.target.checked && (form.meeting_type === 'google_meet' || form.meeting_type === 'zoom') ? 'phone' : form.meeting_type })} />All-day event (task due 9 AM {timeZone})</label>
        {!form.all_day ? <label className="block text-sm font-semibold">Time ({timeZone})<input required type="time" className={`${inputClass} mt-1 font-normal`} value={form.event_time} onChange={(event) => setForm({ ...form, event_time: event.target.value })} /></label> : null}
        <AppointmentMeetingFields value={form} onChange={(meeting) => setForm({ ...form, ...meeting })} disabled={busy || editing?.status === 'cancelled'} allDay={form.all_day} />
        {!editing ? <><label className="block text-sm font-semibold">Link to<select aria-label="Link to" className={`${inputClass} mt-1 font-normal`} value={form.related_type} onChange={(event) => setForm({ ...form, related_type: event.target.value === 'lead' ? 'lead' : event.target.value === 'client' ? 'client' : '', related_id: '' })}><option value="">Standalone appointment</option>{canViewLeads ? <option value="lead">Lead</option> : null}{canViewAccounts ? <option value="client">Account</option> : null}</select></label>
        {form.related_type ? <RecordPicker type={form.related_type} value={form.related_id} scoped={!full} onChange={(id) => setForm({ ...form, related_id: id })} /> : null}</> : null}
        {editing && editing.status !== 'cancelled' ? <label className="block text-sm font-semibold">Change note<textarea required maxLength={2000} value={changeNote} onChange={(event) => setChangeNote(event.target.value)} placeholder="Why is this appointment changing?" className={`${inputClass} mt-1 min-h-20 font-normal`} /></label> : null}
        {form.related_type && canEdit && canSend ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmEmail}
          onChange={(event) => setConfirmEmail(event.target.checked)} />Send appointment confirmation from the appointment agent&apos;s Gmail after saving.</label> : null}
        </fieldset>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          {canEdit && editing?.status === 'scheduled' ? <button type="button" disabled={busy} onClick={() => {
            requestChange(editing, { status: 'cancelled' }, 'Cancel appointment');
          }} className="rounded border border-cui-danger px-3 py-2 text-sm text-cui-danger">Cancel appointment</button> : null}
          <button type="button" disabled={busy} onClick={() => setForm(null)} className="crm-button">Cancel</button>
          {canEdit && editing?.status !== 'cancelled' ? <button type="submit" disabled={busy || Boolean(editing && !changeNote.trim())} className={buttonClass}>{busy ? 'Saving...' : editing ? 'Update Event' : 'Save Event'}</button> : editing?.status === 'cancelled' ? <span className="py-2 text-sm text-cui-muted">Cancelled</span> : null}
        </div>
      </form>
      {editing ? <section aria-label="Appointment change history" className="mt-5 border-t border-cui-border pt-4">
        <h3 className="text-sm font-semibold">Change history</h3>
        {historyLoading ? <p role="status" className="mt-2 text-xs text-cui-muted">Loading history...</p> : null}
        {historyError ? <p role="alert" className="mt-2 text-xs text-cui-danger">{historyError}</p> : null}
        {history.map((change) => <article key={change.id} className="mt-3 rounded-xl bg-cui-light p-3 text-xs"><div className="flex flex-wrap justify-between gap-1 font-semibold"><span>{change.actor_name} / {change.action === 'appointment_cancelled' ? 'Cancelled' : 'Edited'}</span><time className="font-normal text-cui-muted">{formatAgencyDateTime(change.created_at, timeZone)}</time></div><p className="mt-2 whitespace-pre-wrap break-words">{change.note}</p></article>)}
        {!historyLoading && !historyError && !history.length ? <p className="mt-2 text-xs text-cui-muted">No recorded changes.</p> : null}
      </section> : null}
    </Dialog.Content></Dialog.Portal></Dialog.Root> : null}
    {changeRequest ? <Dialog.Root open onOpenChange={(opened) => { if (!opened && !busy) setChangeRequest(null); }}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-[60] bg-cui-dark/40 backdrop-blur-sm" /><Dialog.Content className="fixed left-1/2 top-1/2 z-[60] w-[calc(100%_-_2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-6 shadow-panel" onPointerDownOutside={(event) => event.preventDefault()}>
      <Dialog.Title className="text-lg font-semibold">{changeRequest.title}</Dialog.Title>
      <Dialog.Description className="mb-4 mt-2 text-sm text-cui-muted">{changeRequest.event.subject}{typeof changeRequest.changes.event_date === 'string' ? ` / ${changeRequest.changes.event_date} ${String(changeRequest.changes.event_time ?? 'All day')}` : ''}</Dialog.Description>
      {error ? <p role="alert" className="mb-3 text-sm text-cui-danger">{error}</p> : null}
      <form onSubmit={(event) => { event.preventDefault(); void save(changeRequest.event.id, { ...changeRequest.changes, change_note: changeNote.trim() }, false, changeRequest.event).then((ok) => { if (ok) { setChangeRequest(null); setForm(null); } }); }}>
        <label className="block text-sm font-semibold">Change note<textarea autoFocus required maxLength={2000} disabled={busy} value={changeNote} onChange={(event) => setChangeNote(event.target.value)} placeholder="Why is this appointment changing?" className="crm-input mt-2 min-h-24 font-normal" /></label>
        <div className="mt-4 flex justify-end gap-2"><Dialog.Close disabled={busy} className="crm-button">Keep appointment</Dialog.Close><button disabled={busy || !changeNote.trim()} className={changeRequest.changes.status === 'cancelled' ? 'crm-button-danger' : buttonClass}>{busy ? 'Saving...' : 'Confirm change'}</button></div>
      </form>
    </Dialog.Content></Dialog.Portal></Dialog.Root> : null}
  </SectionLayout>;
}

function AgentAvatar({ agent }: { agent: CalendarAgent }): JSX.Element {
  const [failed, setFailed] = useState(false);
  return <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-[11px] font-bold ring-2 ring-white" style={{ backgroundColor: agent.color, color: calendarTextColor(agent.color) }} aria-hidden>
    {agent.avatar_kind && agent.avatar_value ? <Avatar avatar={{ kind: agent.avatar_kind, value: agent.avatar_value }} label={agent.name} size={32} />
      : agent.avatar_url && !failed ? <img src={agent.avatar_url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : calendarInitials(agent.name)}
  </span>;
}

function SchedulerLoadingShell(): JSX.Element {
  return <SectionLayout title="Calendar & Events">
    <div role="status" aria-label="Loading calendar" aria-busy="true">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cui-border bg-white p-5 shadow-card">
        <div className="space-y-2">
          <div className="h-6 w-48 animate-pulse rounded bg-cui-light" />
          <div className="h-4 w-32 animate-pulse rounded bg-cui-light" />
        </div>
        <div className="flex gap-2"><div className="h-9 w-20 animate-pulse rounded bg-cui-light" /><div className="h-9 w-28 animate-pulse rounded bg-cui-light" /></div>
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
        <Card><CardBody>
          <div aria-hidden="true" className="grid grid-cols-7 gap-1">
            {Array.from({ length: 42 }, (_, day) => <div key={day} className="h-16 animate-pulse rounded border border-cui-light bg-cui-light" />)}
          </div>
        </CardBody></Card>
        <div className="space-y-5">
          <Card><CardHeader>Today</CardHeader><CardBody><div aria-hidden="true" className="h-20 animate-pulse rounded bg-cui-light" /></CardBody></Card>
          <Card><CardHeader>Tasks due today or overdue</CardHeader><CardBody><div aria-hidden="true" className="h-20 animate-pulse rounded bg-cui-light" /></CardBody></Card>
        </div>
      </div>
    </div>
  </SectionLayout>;
}

export default function SchedulerPage(): JSX.Element {
  return <Suspense fallback={<SchedulerLoadingShell />}><Scheduler /></Suspense>;
}
