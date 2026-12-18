import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { agencyInputToIso, isAgencyTimeZone } from '../../../../lib/agency-time';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { calendarBusy } from '../../../../lib/google-calendar';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { isUuid } from '../../../../lib/workspace-validation';

const DAY = 86400000;
type Interval = { block_id: string; user_id: string; starts_at: string; ends_at: string };
type Connection = { user_id: string; status: 'connected' | 'reconnect' | 'disconnected' };

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const from = Date.parse(request.nextUrl.searchParams.get('start') ?? '');
    const to = Date.parse(request.nextUrl.searchParams.get('end') ?? '');
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 62 * DAY) {
      throw new WorkspaceError('Choose a calendar range of at most 62 days.', 400);
    }
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Calendar availability is unavailable.', 503);
    const [team, periods, own] = await Promise.all([
      db.rpc('calendar_team', { p_actor: session.user.id }),
      db.rpc('calendar_team_unavailability', { p_actor: session.user.id, p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() }),
      db.from('calendar_unavailability').select('id,start_local,end_local,time_zone,weekly,repeat_until').eq('user_id', session.user.id).order('start_local'),
    ]);
    if (team.error) throw databaseError(team.error);
    if (periods.error) throw databaseError(periods.error);
    if (own.error) throw databaseError(own.error);
    const members = new Set((team.data as Array<{ user_id: string; active: boolean }>).filter((member) => member.active).map((member) => member.user_id));
    const connections = await db.from('google_calendar_connections').select('user_id,status').in('user_id', [...members]);
    if (connections.error) throw databaseError(connections.error);
    const errors: Array<{ user_id: string; message: string }> = [];
    const google = await Promise.all((connections.data as Connection[]).filter((connection) => connection.status !== 'disconnected').map(async (connection) => {
      if (connection.status !== 'connected') {
        errors.push({ user_id: connection.user_id, message: 'Reconnect Google Calendar to check availability.' });
        return [];
      }
      try {
        const intervals = [];
        for (let cursor = from; cursor < to; cursor += 31 * DAY) {
          intervals.push(...await calendarBusy(db, connection.user_id, new Date(cursor).toISOString(), new Date(Math.min(to, cursor + 31 * DAY)).toISOString()));
        }
        return intervals.map((interval, index) => ({ id: `google:${connection.user_id}:${index}`, user_id: connection.user_id,
          start: interval.start, end: interval.end, source: 'google' as const }));
      } catch (error) {
        console.error('[calendar/availability] Google availability could not be loaded', connection.user_id, error instanceof Error ? error.name : 'unknown');
        errors.push({ user_id: connection.user_id, message: 'Google availability could not be checked. Retry or reconnect Calendar.' });
        return [];
      }
    }));
    return NextResponse.json({
      blocks: own.data,
      intervals: [...(periods.data as Interval[]).map((interval) => ({ id: `crm:${interval.block_id}:${interval.starts_at}`,
        user_id: interval.user_id, start: interval.starts_at, end: interval.ends_at, source: 'crm' })), ...google.flat()],
      errors,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'calendar/availability'); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => !['start_local', 'end_local', 'time_zone', 'weekly', 'repeat_until'].includes(key))
      || typeof body.start_local !== 'string' || typeof body.end_local !== 'string' || !isAgencyTimeZone(body.time_zone)
      || typeof body.weekly !== 'boolean' || (body.repeat_until !== null && body.repeat_until !== undefined && typeof body.repeat_until !== 'string')
      || !agencyInputToIso(body.start_local, body.time_zone) || !agencyInputToIso(body.end_local, body.time_zone)) {
      throw new WorkspaceError('Choose valid unavailable dates, times and time zone.', 400);
    }
    if (body.repeat_until && (typeof body.repeat_until !== 'string' || !agencyInputToIso(`${body.repeat_until}T12:00`, body.time_zone))) {
      throw new WorkspaceError('Choose a valid repeat end date.', 400);
    }
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Calendar availability is unavailable.', 503);
    const saved = await db.rpc('save_calendar_unavailability', { p_actor: session.user.id, p_start: body.start_local,
      p_end: body.end_local, p_zone: body.time_zone, p_weekly: body.weekly, p_until: body.repeat_until || null });
    if (saved.error) throw databaseError(saved.error);
    return NextResponse.json(saved.data, { status: 201 });
  } catch (error) { return workspaceApiError(error, 'calendar/unavailability'); }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => key !== 'id') || !isUuid(body.id)) throw new WorkspaceError('Choose an unavailable period.', 400);
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Calendar availability is unavailable.', 503);
    const result = await db.rpc('delete_calendar_unavailability', { p_actor: session.user.id, p_id: body.id });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ ok: true });
  } catch (error) { return workspaceApiError(error, 'calendar/unavailability'); }
}
