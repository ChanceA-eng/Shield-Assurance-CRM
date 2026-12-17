import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/leads/opportunities/decisions/route';
import { GET } from '../app/api/leads/opportunities/route';
import { getApiSession } from './api-auth';
import { leadOpportunities } from './lead-opportunities';
import { getSupabaseServerClient } from './supabase-server';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6', leadId = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const leads = [{ id: leadId, full_name: 'Synthetic lead', account_id: null, primary_coverage: 'Home', line_of_business: 'personal', form_payload: null }];
const requests: URL[] = [];
let visible = true, stale = false, writeError: string | null = null;
let rpcBody: Record<string, unknown> | null = null;
function request(key?: string, revision: number | null = 1): NextRequest {
  const suggestion = leadOpportunities(leads, [], new Date())[0].suggestions[0];
  return new NextRequest('http://localhost/api/leads/opportunities/decisions', { method: 'POST',
    headers: { origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ lead_id: leadId, suggestion_type: suggestion.type, evidence_key: key ?? suggestion.evidence_key,
      disposition: 'outside_coverage', notes: 'Confirmed', revision }) });
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-07-01T18:00:00Z'));
  requests.length = 0; visible = true; stale = false; writeError = null; rpcBody = null;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'leads.view': 'agency', 'leads.edit': 'assigned' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requests.push(url);
      if (url.pathname.endsWith('/rpc/save_lead_opportunity_decision')) {
        rpcBody = JSON.parse(String(init?.body));
        if (writeError || stale) return new Response(JSON.stringify({ code: writeError ?? '40001', message: 'write failed' }), { status: 400 });
        return new Response(JSON.stringify({ id: 'decision', revision: 2 }), { headers: { 'Content-Type': 'application/json' } });
      }
      const data = url.pathname.endsWith('/leads') ? (visible ? leads : [])
        : [];
      return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
afterEach(() => vi.useRealTimers());

it('limits editing to assigned leads and uses a revision for concurrent changes', async () => {
  expect((await POST(request())).status).toBe(200);
  expect(requests[0].searchParams.get('or')).toContain(`agent_user_id.eq.${actor}`);
  expect(requests[0].searchParams.get('or')).toContain(`csr_user_id.eq.${actor}`);
  expect(rpcBody).toMatchObject({ p_revision: 1, p_lead_scope: 'assigned', p_account_scope: 'none' });
  stale = true;
  expect((await POST(request())).status).toBe(409);
});
it('rejects inaccessible leads and stale evidence before writing', async () => {
  visible = false;
  expect((await POST(request())).status).toBe(404);
  expect(requests).toHaveLength(1);
  requests.length = 0; visible = true;
  expect((await POST(request('0'.repeat(64)))).status).toBe(409);
  expect(requests).toHaveLength(2);
});
it('requires both view and edit permissions before reading records', async () => {
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'leads.view': 'agency' } } });
  expect((await POST(request())).status).toBe(403);
  expect(requests).toHaveLength(0);
});
it('reports duplicate first decisions and missing migrations', async () => {
  writeError = '23505';
  expect((await POST(request(undefined, null))).status).toBe(409);
  writeError = '42P01';
  const response = await POST(request(undefined, null));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ message: expect.stringContaining('migration') });
});
it('reports a write-time evidence conflict without saving the old decision', async () => {
  let currentLead = { ...leads[0] };
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname.endsWith('/leads')) return new Response(JSON.stringify([currentLead]), { headers: { 'Content-Type': 'application/json' } });
      if (url.pathname.endsWith('/client_assets')) return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
      if (url.pathname.endsWith('/rpc/save_lead_opportunity_decision') && init?.method === 'POST') {
        currentLead = { ...currentLead, primary_coverage: 'Auto' };
        return new Response(JSON.stringify({ code: '40001', message: 'This opportunity changed. Refresh before saving.' }), { status: 400 });
      }
      return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  expect((await POST(request(undefined, null))).status).toBe(409);
  const result = await GET(new NextRequest('http://localhost/api/leads/opportunities'));
  expect(await result.json()).toMatchObject({ total: 1, items: [{ suggestions: [{
    evidence: expect.stringContaining('Auto'), decision: null, decision_revision: null,
  }] }] });
});
it('passes the complete visible linked-account evidence to the atomic write', async () => {
  const accountId = '55555555-5555-4555-8555-555555555555';
  const vehicleId = '66666666-6666-4666-8666-666666666666';
  const linkedLead = { ...leads[0], account_id: accountId };
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'leads.view': 'agency', 'leads.edit': 'assigned', 'accounts.view': 'assigned' } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname.endsWith('/rpc/save_lead_opportunity_decision')) {
        rpcBody = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ id: 'decision', revision: 1 }), { headers: { 'Content-Type': 'application/json' } });
      }
      const rows = url.pathname.endsWith('/leads') ? [linkedLead] : url.pathname.endsWith('/clients') ? [{ id: accountId }]
        : url.pathname.endsWith('/client_assets') && url.searchParams.has('client_id')
          ? [{ id: vehicleId, lead_id: null, client_id: accountId, asset_type: 'vehicle' }] : [];
      return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  expect((await POST(request(undefined, null))).status).toBe(200);
  expect(rpcBody).toMatchObject({ p_account_scope: 'assigned', p_account_visible: true, p_lead_scope: 'assigned',
    p_lead_snapshot: { account_id: accountId, primary_coverage: 'Home' },
    p_assets: [{ id: vehicleId, asset_type: 'vehicle' }] });
});
