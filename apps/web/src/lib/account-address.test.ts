import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET, PATCH } from '../app/api/account/address/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));

const user: User = { id: '10000000-0000-4000-8000-000000000001', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const address = { street: '123 Test St', unit: '', city: 'Test', region: 'AZ', postal_code: '85000', country: 'US' };
let calls: Array<{ url: URL; body: Record<string, unknown> | null }>;
const request = (body: unknown): NextRequest => new NextRequest('http://localhost/api/account/address', {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
  calls = [];
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false }, global: { fetch: async (url, init) => {
      calls.push({ url: new URL(String(url)), body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json(init?.method === 'GET' ? address : null);
    } },
  }));
});

describe('private home address', () => {
  it('reads and writes only the signed-in user and does not cache reads', async () => {
    const response = await GET(new NextRequest('http://localhost/api/account/address'));
    expect(await response.json()).toEqual({ address });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(calls[0]?.url.searchParams.get('user_id')).toBe(`eq.${user.id}`);
    expect((await PATCH(request(address))).status).toBe(200);
    expect(calls[1]?.body).toMatchObject({ user_id: user.id, ...address });
  });
  it('rejects attempts to choose another user or save invalid fields', async () => {
    expect((await PATCH(request({ ...address, user_id: 'other' }))).status).toBe(400);
    expect((await PATCH(request({ ...address, street: 'a'.repeat(201) }))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('requires authentication', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user: null, error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) });
    expect((await GET(new NextRequest('http://localhost/api/account/address'))).status).toBe(401);
    expect((await PATCH(request(address))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
