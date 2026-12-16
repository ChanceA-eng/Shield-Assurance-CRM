import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { PATCH } from '../app/api/retention/settings/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const user = { id: '168413e9-a6a4-4dff-a8bf-8f8df83dace6', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
let stale = false;
let missing = false;
const body = { premium_percent: 15, premium_dollars: 200, revision: 1 };
function request(payload: object = body): NextRequest {
  return new NextRequest('http://localhost/api/retention/settings', { method: 'PATCH',
    headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify(payload) });
}
beforeEach(() => {
  requests.length = 0; stale = false; missing = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'agency.manage': 'agency' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      requests.push(new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url));
      if (missing) return new Response(JSON.stringify({ code: 'PGRST205', message: 'not installed' }), { status: 404 });
      return new Response(JSON.stringify(stale ? null : { ...body, revision: 2 }), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
it('allows administrators to update thresholds with a version check', async () => {
  expect((await PATCH(request())).status).toBe(200);
  expect(requests[0].searchParams.get('revision')).toBe('eq.1');
});
it('rejects unauthorized users before accessing the database', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'policies.view': 'agency' } } });
  expect((await PATCH(request())).status).toBe(403);
  expect(requests).toHaveLength(0);
});
it('returns conflicts and actionable missing-schema errors', async () => {
  stale = true;
  expect((await PATCH(request())).status).toBe(409);
  missing = true;
  const response = await PATCH(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ message: expect.stringContaining('20261211140000') });
});
it('validates thresholds before writing', async () => {
  expect((await PATCH(request({ ...body, premium_percent: -1 }))).status).toBe(400);
  expect(requests).toHaveLength(0);
});
