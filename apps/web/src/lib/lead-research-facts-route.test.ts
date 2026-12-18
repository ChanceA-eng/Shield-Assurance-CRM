import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { GET } from '../app/api/leads/[id]/research-facts/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));

const id = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const request = new NextRequest(`http://localhost/api/leads/${id}/research-facts`);
const context = { params: Promise.resolve({ id }) };
let calls: Array<{ path: string; args: unknown }>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getApiSession).mockResolvedValue({ user: { id: 'actor' }, error: null } as Awaited<ReturnType<typeof getApiSession>>);
  calls = [];
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, args: JSON.parse(String(init?.body)) });
      return Response.json({ business: null, job: null });
    } },
    auth: { persistSession: false, autoRefreshToken: false },
  }));
});

describe('lead research facts route', () => {
  it('uses the scoped read-only research RPC without starting a job', async () => {
    const response = await GET(request, context);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ facts: [] });
    expect(calls).toEqual([{ path: '/rest/v1/rpc/get_record_business_research',
      args: { p_actor: 'actor', p_type: 'lead', p_id: id } }]);
  });
  it('does not access research when authentication fails', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) } as Awaited<ReturnType<typeof getApiSession>>);
    expect((await GET(request, context)).status).toBe(401);
    expect(calls).toEqual([]);
  });
  it('rejects invalid record ids before database access', async () => {
    expect((await GET(request, { params: Promise.resolve({ id: 'bad' }) })).status).toBe(400);
    expect(calls).toEqual([]);
  });
});
