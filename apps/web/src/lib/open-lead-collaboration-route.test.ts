import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET, POST } from '../app/api/leads/[id]/collaboration/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const lead = '22222222-2222-4222-8222-222222222222';
const agent = '33333333-3333-4333-8333-333333333333';
const calls: Array<{ path: string; body: unknown }> = [];
let databaseError: { code: string; message: string } | null = null;
const context = { params: Promise.resolve({ id: lead }) };
const get = () => new NextRequest(`http://localhost/api/leads/${lead}/collaboration`);
const post = (body: object) => new NextRequest(`http://localhost/api/leads/${lead}/collaboration`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
  calls.length = 0; databaseError = null;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'leads.view': 'assigned', 'leads.open_assign': 'agency' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      calls.push({ path: url.pathname, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      return new Response(JSON.stringify(databaseError ?? (url.pathname.endsWith('/assign_open_lead') ? 2 : { lead: { id: lead } })),
        { status: databaseError ? 400 : 200, headers: { 'content-type': 'application/json' } });
    } },
  }));
});

it('uses the authenticated actor and validated revision for assignment', async () => {
  expect((await GET(get(), context)).status).toBe(200);
  expect((await POST(post({ user_id: agent, revision: 1 }), context)).status).toBe(200);
  expect(calls[0].body).toEqual({ p_actor: user.id, p_lead: lead });
  expect(calls[1].body).toEqual({ p_actor: user.id, p_lead: lead, p_user: agent, p_revision: 1 });
});

it('rejects unauthorized and invalid requests and surfaces concurrent changes', async () => {
  expect((await POST(post({ user_id: agent, revision: 0 }), context)).status).toBe(400);
  expect(calls).toHaveLength(0);
  databaseError = { code: '40001', message: 'This lead assignment changed. Refresh and retry.' };
  expect((await POST(post({ user_id: agent, revision: 1 }), context)).status).toBe(409);
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'leads.view': 'assigned' } } });
  expect((await GET(get(), context)).status).toBe(403);
  expect(calls).toHaveLength(1);
});
