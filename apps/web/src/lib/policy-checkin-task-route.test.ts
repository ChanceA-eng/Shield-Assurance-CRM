import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET, POST } from '../app/api/tasks/policy-checkin/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const task = '22222222-2222-4222-8222-222222222222';
const item = '33333333-3333-4333-8333-333333333333';
const account = '44444444-4444-4444-8444-444444444444';
const policy = '55555555-5555-4555-8555-555555555555';
const stamp = '2026-01-01T00:00:00.000Z';
const calls: Array<{ path: string; body: unknown }> = [];
let canWorkCheckin = false;
const post = (body: object) => new NextRequest('http://localhost/api/tasks/policy-checkin', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const data = { task_id: task, expected_updated_at: stamp, item_ids: [item], outcome: 'completed', notes: 'Reviewed' };

beforeEach(() => {
  calls.length = 0;
  canWorkCheckin = false;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
    'tasks.view': 'agency', 'tasks.edit': 'agency', 'accounts.view': 'agency', 'policies.view': 'agency',
  } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      calls.push({ path: url.pathname, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      const body = url.pathname.endsWith('/tasks') ? { id: task, account_id: account, action_category: 'policy_checkin', updated_at: stamp }
        : url.pathname.endsWith('/can_work_policy_checkin') ? canWorkCheckin
          : url.pathname.endsWith('/policy_checkin_items') ? [{ id: item, policy_id: policy, status: 'open' }]
          : url.pathname.endsWith('/policies') ? [{ id: policy, carrier: 'Example' }]
            : url.pathname.endsWith('/record_policy_checkin') ? { status: 'completed', remaining: 0 } : null;
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    } },
  }));
});

it('denies access without policy visibility or an assigned check-in grant', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'tasks.view': 'agency' } } });
  expect((await GET(new NextRequest(`http://localhost/api/tasks/policy-checkin?task_id=${task}`))).status).toBe(403);
  expect(calls.some((call) => call.path.endsWith('/can_work_policy_checkin'))).toBe(true);
  expect(calls.some((call) => call.path.endsWith('/policy_checkin_items'))).toBe(false);
});

it('allows a self-scoped agent to load and complete their authorized check-in', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'tasks.view': 'self', 'tasks.edit': 'self', 'accounts.view': 'assigned' } } });
  canWorkCheckin = true;
  expect((await GET(new NextRequest(`http://localhost/api/tasks/policy-checkin?task_id=${task}`))).status).toBe(200);
  expect((await POST(post(data))).status).toBe(200);
  expect(calls.filter((call) => call.path.endsWith('/can_work_policy_checkin')).map((call) => call.body)).toEqual([
    { p_actor: user.id, p_task: task, p_permission: 'tasks.view' },
    { p_actor: user.id, p_task: task, p_permission: 'tasks.edit' },
  ]);
});

it('rejects missing notes and invalid unanswered follow-ups before recording any outcome', async () => {
  expect((await POST(post({ ...data, notes: ' ' }))).status).toBe(400);
  expect((await POST(post({ ...data, outcome: 'no_answer', follow_up_at: '2020-01-01T00:00:00Z' }))).status).toBe(400);
  expect(calls.some((call) => call.path.endsWith('/record_policy_checkin'))).toBe(false);
});

it('records selected checkpoints with the authenticated actor and loaded version', async () => {
  expect((await POST(post(data))).status).toBe(200);
  expect(calls.find((call) => call.path.endsWith('/record_policy_checkin'))?.body).toMatchObject({
    p_task: task, p_actor: user.id, p_expected_updated_at: stamp, p_item_ids: [item], p_notes: 'Reviewed',
  });
});
