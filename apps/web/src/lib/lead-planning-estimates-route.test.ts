import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/leads/planning-estimates/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: URL[] = [];
let failure = false;
let leads: Array<{ id: string; source: string | null; state: string; line_of_business: string }>;

beforeEach(() => {
  requests.length = 0;
  failure = false;
  leads = Array.from({ length: 501 }, (_, index) => ({ id: `lead-${index}`, source: index % 2 ? 'referral' : 'prospect',
    state: 'AZ', line_of_business: index === 500 ? 'unknown' : 'Auto' }));
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: true } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      if (failure) return new Response(JSON.stringify({ code: 'XX000', message: 'database unavailable' }), { status: 500 });
      const offset = Number(url.searchParams.get('offset') ?? 0);
      return new Response(JSON.stringify(leads.slice(offset, offset + 500)), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});

it('estimates the complete open book without exposing the source profiles', async () => {
  const response = await GET(new NextRequest('http://localhost/api/leads/planning-estimates'));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ count: 501, total: 737429.62, partial_total: 737429.62, missing: 0 });
  expect(body.estimates[0]).toEqual({ id: 'lead-0', amount: 1471.24, inferred: false });
  expect(body.estimates[500]).toEqual({ id: 'lead-500', amount: 1809.62, inferred: true, issue: 'unsupported_coverage' });
  expect(requests.some((url) => url.searchParams.get('offset') === '500')).toBe(true);
  expect(requests[0].searchParams.get('archived_at')).toBe('is.null');
  expect(requests[0].searchParams.get('select')).toContain('est_employees,est_revenue');
  expect(requests[0].searchParams.get('status')).not.toContain('won');
  expect(JSON.stringify(body)).not.toContain('form_payload');
});

it('restricts assigned users before filtering and estimating', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null,
    teamAccess: { mode: 'restricted', grants: { 'leads.view': 'assigned' } } });
  const body = await (await GET(new NextRequest('http://localhost/api/leads/planning-estimates?audience=leads&status=won'))).json();
  expect(body).toMatchObject({ count: 250, total: 367810, missing: 0 });
  expect(requests[0].searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(requests[0].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(requests[0].searchParams.get('status')).toBe('eq.won');
});

it('returns a correction reason when coverage is missing', async () => {
  leads = [{ id: 'missing', source: null, state: 'AZ', line_of_business: '' }];
  const body = await (await GET(new NextRequest('http://localhost/api/leads/planning-estimates'))).json();
  expect(body.estimates).toEqual([{ id: 'missing', amount: 1809.62, inferred: true, issue: 'missing_coverage' }]);
});

it('rejects unauthorized and invalid requests and reports database errors', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {} } });
  expect((await GET(new NextRequest('http://localhost/api/leads/planning-estimates'))).status).toBe(403);
  expect(requests).toHaveLength(0);
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy', policyAdmin: true } });
  expect((await GET(new NextRequest('http://localhost/api/leads/planning-estimates?status=other'))).status).toBe(400);
  failure = true;
  expect((await GET(new NextRequest('http://localhost/api/leads/planning-estimates'))).status).toBe(500);
});
