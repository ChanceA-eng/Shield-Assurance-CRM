import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { GET } from '../app/api/settings/policy-checkins/route';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: string[] = [];
const request = () => new NextRequest('http://localhost/api/settings/policy-checkins?review=true');

beforeEach(() => {
  requests.length = 0;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
    'automation.view': 'agency', 'accounts.view': 'agency', 'policies.view': 'agency',
  } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url.pathname);
      const data = url.pathname.endsWith('/policies') ? [
        { id: 'p1', client_id: 'a1', account_id: null, insured_name: 'First', carrier: 'Carrier', policy_number: 'P1',
          effective_date: '2026-01-01', renewal_date: '2026-07-01', expiration_date: null },
        { id: 'p2', client_id: 'a2', account_id: null, insured_name: 'Second', carrier: 'Carrier', policy_number: 'P2',
          effective_date: null, renewal_date: '2026-07-01', expiration_date: null },
        { id: 'p3', client_id: null, account_id: null, insured_name: 'Third', carrier: null, policy_number: null,
          effective_date: '2026-08-01', renewal_date: '2026-07-01', expiration_date: null },
      ] : [
        { id: 'a1', full_name: 'First', account_type: 'personal' },
        { id: 'a2', full_name: 'Second', account_type: null },
      ];
      return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
    } },
  }));
});

it('lists only policies needing correction and identifies their missing account, classification, or dates', async () => {
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ policies: [
    expect.objectContaining({ id: 'p2', account_id: 'a2', issues: ['Set account type', 'Correct policy dates'] }),
    expect.objectContaining({ id: 'p3', account_id: null, issues: ['Link an account', 'Correct policy dates'] }),
  ] });
});

it('does not expose policy or account data to automation-only administrators', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'automation.view': 'agency' } } });
  expect((await GET(request())).status).toBe(403);
  expect(requests).toEqual([]);
});
