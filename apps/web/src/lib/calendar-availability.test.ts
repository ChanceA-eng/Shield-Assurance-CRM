import { beforeEach, expect, it, vi } from 'vitest';
import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { GET, POST } from '../app/api/calendar/availability/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const id = '10000000-0000-4000-8000-000000000001';
const colleague = '20000000-0000-4000-8000-000000000002';
const user: User = { id, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01T00:00:00Z' };
const request = (query = '', body?: unknown) => new NextRequest(`http://localhost/api/calendar/availability${query}`,
  body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
const range = '?start=2030-01-01T00:00:00Z&end=2030-02-12T00:00:00Z';
let paths: string[];
beforeEach(() => {
  vi.clearAllMocks(); paths = [];
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input)); paths.push(url.pathname);
      if (url.pathname.endsWith('/calendar_team_unavailability')) return Response.json([{ block_id: 'period', user_id: colleague, starts_at: '2030-01-02T10:00:00Z', ends_at: '2030-01-02T11:00:00Z' }]);
      return Response.json([]);
    } },
  }));
});

it('returns CRM unavailable periods without requesting Google calendars', async () => {
  const response = await GET(request(range));
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.intervals).toHaveLength(1);
  expect(result.intervals[0]).toEqual({ id: 'crm:period:2030-01-02T10:00:00Z', user_id: colleague,
    start: '2030-01-02T10:00:00Z', end: '2030-01-02T11:00:00Z', source: 'crm' });
  expect(paths).toEqual(expect.arrayContaining(['/rest/v1/rpc/calendar_team_unavailability', '/rest/v1/calendar_unavailability']));
  expect(paths).not.toContain('/rest/v1/google_calendar_connections');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
});

it('rejects unauthenticated, invalid ranges, and nonexistent local times before database access', async () => {
  vi.mocked(getApiSession).mockResolvedValueOnce({ user: null, error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) });
  expect((await GET(request(range))).status).toBe(401);
  expect((await GET(request('?start=2030-01-01&end=2031-01-01'))).status).toBe(400);
  expect((await POST(request('', { start_local: '2030-03-10T02:30', end_local: '2030-03-10T04:00',
    time_zone: 'America/New_York', weekly: true }))).status).toBe(400);
  expect(paths).toEqual([]);
});
