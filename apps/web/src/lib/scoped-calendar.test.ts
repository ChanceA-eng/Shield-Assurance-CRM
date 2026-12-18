import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET, PATCH } from '../app/api/events/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { activeAgencyMember } from './agency-membership';
import { syncAppointment } from './appointment-lifecycle';
import { calendarBusy } from './google-calendar';
import { GET as team, PATCH as color } from '../app/api/calendar/team/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn(), apiActorName: () => 'Covering agent' }));
vi.mock('./appointment-lifecycle', async (original) => ({ ...await original<typeof import('./appointment-lifecycle')>(), syncAppointment: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./agency-membership', () => ({ activeAgencyMember: vi.fn() }));
vi.mock('./automation-settings', () => ({ getAgencyTimeZone: vi.fn().mockResolvedValue('America/Phoenix') }));
vi.mock('./google-calendar', async (original) => ({ ...await original<typeof import('./google-calendar')>(), calendarBusy: vi.fn() }));

const user: User = { id: '10000000-0000-4000-8000-000000000001', aud: 'authenticated',
  app_metadata: {}, user_metadata: {}, created_at: '' };
const event = '20000000-0000-4000-8000-000000000002';
const fetcher = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(calendarBusy).mockResolvedValue([]);
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: {
    mode: 'restricted', grants: { 'calendar.view': 'self', 'calendar.edit': 'self' },
  } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://db.example.invalid', 'test-key', {
    global: { fetch: fetcher }, auth: { persistSession: false },
  }));
});

it('reads shared calendar rows through the membership-checked database function', async () => {
  fetcher.mockResolvedValue(Response.json([], { headers: { 'content-range': '*/0' } }));
  const response = await GET(new NextRequest('https://crm.example.invalid/api/events'));
  expect(response.status).toBe(200);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(new URL(String(fetcher.mock.calls[0][0])).pathname).toBe('/rest/v1/rpc/team_calendar_events');
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ p_actor: user.id });
});

it('denies a rejected calendar membership before reading or mutating an appointment', async () => {
  fetcher.mockResolvedValue(Response.json({ code: '42501', message: 'Forbidden' }, { status: 403 }));
  const response = await PATCH(new NextRequest('https://crm.example.invalid/api/events', {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: event, subject: 'Changed', change_note: 'Covering for the agent.', expected_revision: 0 }),
  }));
  expect(response.status).toBe(403);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(new URL(String(fetcher.mock.calls[0][0])).pathname).toBe('/rest/v1/rpc/team_calendar_events');
});

it('audits the editor but checks availability and syncs using the original appointment owner', async () => {
  const owner = '30000000-0000-4000-8000-000000000003';
  const row = { id: event, user_id: owner, subject: 'Review', event_date: '2030-01-15', event_time: '10:00',
    all_day: false, status: 'scheduled', meeting_type: 'phone', calendar_sync: false,
    duration_minutes: 30, revision: 3, time_zone: 'America/Phoenix', sync_status: 'pending' };
  fetcher.mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/google_calendar_connections')) return Response.json({ user_id: owner, status: 'connected' });
    if (url.pathname.endsWith('/team_calendar_events') || url.pathname.endsWith('/events')
      || url.pathname.endsWith('/save_calendar_event')) return Response.json(row);
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  vi.mocked(syncAppointment).mockResolvedValue({ ...row, sync_status: 'synced' } as Awaited<ReturnType<typeof syncAppointment>>);
  const response = await PATCH(new NextRequest('https://crm.example.invalid/api/events', {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: event, event_time: '11:00', expected_revision: 3, change_note: 'Client called while the agent was away.' }),
  }));
  expect(response.status).toBe(200);
  const save = fetcher.mock.calls.find(([input]) => String(input).includes('/save_calendar_event'));
  expect(JSON.parse(String(save?.[1]?.body))).toMatchObject({ p_user: user.id, p_actor: 'Covering agent',
    p_changes: { change_note: 'Client called while the agent was away.' } });
  expect(syncAppointment).toHaveBeenCalledWith(expect.anything(), owner, event);
  expect(calendarBusy).toHaveBeenCalledWith(expect.anything(), owner, expect.any(String), expect.any(String), undefined);
  const read = fetcher.mock.calls.find(([input]) => new URL(String(input)).pathname.endsWith('/events'));
  expect(new URL(String(read?.[0])).searchParams.get('user_id')).toBe(`eq.${owner}`);
});

it('returns the calendar roster without granting team administration and saves only the current member color', async () => {
  fetcher.mockImplementation(async () => Response.json([]));
  const response = await team(new NextRequest('https://crm.example.invalid/api/calendar/team'));
  expect(await response.json()).toEqual({ current_user_id: user.id, agents: [] });
  fetcher.mockClear();
  const changed = await color(new NextRequest('https://crm.example.invalid/api/calendar/team', {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ color: '#AABBCC' }),
  }));
  expect(changed.status).toBe(200);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ p_actor: user.id, p_color: '#aabbcc' });
  fetcher.mockClear();
  expect((await color(new NextRequest('https://crm.example.invalid/api/calendar/team', {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ color: '#aabbcc', user_id: event }),
  }))).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
