import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/leads/opportunities/shared-decisions/route';
import { POST as postBatch } from '../app/api/leads/opportunities/shared-decisions/batch/route';
import { getApiSession } from './api-auth';
import { retentionWriteScope } from './retention-access';
import { sharedOpportunityBook, type SharedOpportunity } from './shared-opportunity-book';
import { getSupabaseServerClient } from './supabase-server';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./retention-access', () => ({ retentionWriteScope: vi.fn() }));
vi.mock('./shared-opportunity-book', () => ({ sharedOpportunityBook: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const lead = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
const account = '55555555-5555-4555-8555-555555555555';
const user = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const leadEvidence = 'a'.repeat(64), accountEvidence = 'b'.repeat(64);
let saved: Record<string, unknown> | null;
let dbError: string | null;
const item: SharedOpportunity = { match: { leadId: lead, accountId: account, leadType: 'commercial_auto',
  accountType: 'commercial_auto', leadEvidence, accountEvidence }, leadRevision: 1, accountRevision: null,
  revision: 2, decision: null, conflict: false, supersedesLocal: true, canEdit: true };

function request(overrides: Record<string, unknown> = {}) {
  return new NextRequest('http://localhost/api/leads/opportunities/shared-decisions', { method: 'POST',
    headers: { origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ lead_id: lead, account_id: account, lead_type: 'commercial_auto',
      lead_evidence: leadEvidence, account_evidence: accountEvidence, lead_revision: 1, account_revision: null,
      revision: 2, disposition: 'follow_up', notes: 'Review', ...overrides }) });
}
beforeEach(() => {
  saved = null; dbError = null;
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted',
    grants: { 'leads.view': 'assigned', 'leads.edit': 'assigned', 'accounts.view': 'assigned',
      'policies.view': 'assigned', 'policies.edit': 'assigned' } } });
  vi.mocked(retentionWriteScope).mockResolvedValue('assigned');
  vi.mocked(sharedOpportunityBook).mockResolvedValue({ items: [item], warning: null });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (_input, init) => {
      saved = JSON.parse(String(init?.body));
      if (!dbError) vi.mocked(sharedOpportunityBook).mockResolvedValue({ warning: null, items: [{ ...item, revision: 3,
        decision: { lead_id: lead, account_id: account, lead_type: 'commercial_auto', account_type: 'commercial_auto',
          lead_evidence: leadEvidence, account_evidence: accountEvidence, lead_revision: 1, account_revision: null,
          disposition: 'follow_up', notes: 'Review', revision: 3, updated_by: actor } }] });
      return dbError ? new Response(JSON.stringify({ code: dbError, message: 'write failed' }), { status: 400 })
        : new Response(JSON.stringify({ id: 'decision', revision: 3 }), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
});
it('reports when evidence changes while the decision is saved', async () => {
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async () => {
      vi.mocked(sharedOpportunityBook).mockResolvedValue({ items: [], warning: null });
      return new Response(JSON.stringify({ id: 'decision', revision: 3 }), { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ message: expect.stringContaining('saved, but the opportunity changed') });
});

it('saves both evidence fingerprints and all revisions under assigned scopes', async () => {
  expect((await POST(request())).status).toBe(200);
  expect(saved).toMatchObject({ p_lead_scope: 'assigned', p_account_scope: 'assigned', p_lead_evidence: leadEvidence,
    p_account_evidence: accountEvidence, p_lead_revision: 1, p_account_revision: null, p_revision: 2 });
});
it('rejects inaccessible and stale linked opportunities before writing', async () => {
  vi.mocked(sharedOpportunityBook).mockResolvedValue({ items: [{ ...item, canEdit: false }], warning: null });
  expect((await POST(request())).status).toBe(404);
  vi.mocked(sharedOpportunityBook).mockResolvedValue({ items: [item], warning: null });
  expect((await POST(request({ account_evidence: 'c'.repeat(64) }))).status).toBe(409);
  expect((await POST(request({ lead_revision: 2 }))).status).toBe(409);
  expect(saved).toBeNull();
});
it('requires both lead and account editing rights and reports concurrent writes', async () => {
  vi.mocked(retentionWriteScope).mockResolvedValue(null);
  expect((await POST(request())).status).toBe(403);
  vi.mocked(retentionWriteScope).mockResolvedValue('assigned');
  dbError = '40001';
  expect((await POST(request())).status).toBe(409);
  dbError = '42P01';
  expect((await POST(request())).status).toBe(503);
});
it('saves every matched lead in an atomic account review and rejects incomplete batches', async () => {
  const secondId = '66666666-6666-4666-8666-666666666666';
  const second: SharedOpportunity = { ...item, match: { ...item.match, leadId: secondId }, revision: null, leadRevision: null };
  const candidates = [item, second];
  const entries = candidates.map((candidate) => ({ lead_id: candidate.match.leadId, lead_type: candidate.match.leadType,
    lead_evidence: candidate.match.leadEvidence, account_evidence: candidate.match.accountEvidence,
    lead_revision: candidate.leadRevision, account_revision: candidate.accountRevision, revision: candidate.revision }));
  const batchRequest = (submitted: typeof entries) => new NextRequest('http://localhost/api/leads/opportunities/shared-decisions/batch', {
    method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ account_id: account, account_type: 'commercial_auto', entries: submitted, disposition: 'follow_up', notes: 'Review' }),
  });
  vi.mocked(sharedOpportunityBook).mockResolvedValue({ items: candidates, warning: null });
  expect((await postBatch(batchRequest(entries.slice(0, 1)))).status).toBe(409);
  expect(saved).toBeNull();
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (_input, init) => {
      saved = JSON.parse(String(init?.body));
      vi.mocked(sharedOpportunityBook).mockResolvedValue({ warning: null, items: candidates.map((candidate) => ({ ...candidate,
        decision: { lead_id: candidate.match.leadId, account_id: account, lead_type: 'commercial_auto', account_type: 'commercial_auto',
          lead_evidence: leadEvidence, account_evidence: accountEvidence, lead_revision: candidate.leadRevision, account_revision: null,
          disposition: 'follow_up', notes: 'Review', revision: 3, updated_by: actor } })) });
      return new Response(JSON.stringify(candidates.map((candidate) => ({ lead_id: candidate.match.leadId, revision: 3 }))),
        { headers: { 'Content-Type': 'application/json' } });
    } },
  }));
  expect((await postBatch(batchRequest(entries))).status).toBe(200);
  expect(saved).toMatchObject({ p_account_id: account, p_entries: expect.arrayContaining([
    expect.objectContaining({ lead_id: lead }), expect.objectContaining({ lead_id: secondId }),
  ]) });
});
