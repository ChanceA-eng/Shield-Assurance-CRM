import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET, POST, DELETE } from '../app/api/leads/[id]/tags/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const id = 'e9c01a31-1e57-4a26-b3d4-65e5a7b1f88a';
const other = 'e9c01a31-1e57-4a26-b3d4-65e5a7b1f88b';
const user: User = { id, aud: 'authenticated', created_at: '2026-11-30T00:00:00Z', app_metadata: {}, user_metadata: {} };
const context = { params: Promise.resolve({ id }) };
let assigned: string;
let calls: Array<{ url: URL; method: string; body: unknown }>;
function request(method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/leads/${id}/tags`, { method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
}
beforeEach(() => {
  assigned = id; calls = []; vi.clearAllMocks();
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
    'leads.view': 'assigned', 'leads.edit': 'assigned',
  } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://db.example.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input)); const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.pathname.endsWith('/leads')) return Response.json({ id, agent_user_id: assigned });
      return Response.json(method === 'GET' ? [{ id: other, tag: 'Website' }] : { id: other, tag: 'Website' });
    } },
  }));
});
describe('lead tags', () => {
  it('reads and edits tags scoped to an assigned lead', async () => {
    expect(await (await GET(request(), context)).json()).toEqual([{ id: other, tag: 'Website' }]);
    expect((await POST(request('POST', { tag: ' Website ' }), context)).status).toBe(200);
    expect(calls[3]?.body).toEqual({ lead_id: id, tag: 'Website' });
    expect((await DELETE(request('DELETE', { id: other }), context)).status).toBe(200);
    expect(calls[5]?.url.searchParams.get('lead_id')).toBe(`eq.${id}`);
  });
  it('does not expose or edit an unassigned member’s lead', async () => {
    assigned = other;
    expect((await GET(request(), context)).status).toBe(404);
    expect((await POST(request('POST', { tag: 'Website' }), context)).status).toBe(404);
    expect(calls.every((call) => call.url.pathname.endsWith('/leads'))).toBe(true);
  });
  it('requires lead edit permission and validates the tag', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'leads.view': 'assigned' } } });
    expect((await POST(request('POST', { tag: 'Website' }), context)).status).toBe(403);
    expect(calls).toHaveLength(0);
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
    expect((await POST(request('POST', { tag: 'x'.repeat(101) }), context)).status).toBe(400);
    expect(calls.every((call) => call.url.pathname.endsWith('/leads'))).toBe(true);
  });
});
