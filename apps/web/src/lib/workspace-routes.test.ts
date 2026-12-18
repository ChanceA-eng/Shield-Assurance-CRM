import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseServerClient } from './supabase-server';
import { getApiSession, requireApiSession } from './api-auth';
import { endOfAgencyDay, startOfAgencyDay } from './agency-time';
import { POST as addAsset, PATCH as changeAsset } from '../app/api/record-assets/route';
import { POST as addNote, PATCH as changeNote } from '../app/api/interactions/route';
import { GET as getTasks, POST as addTask, PATCH as changeTask } from '../app/api/tasks/route';
import { GET as getLead } from '../app/api/leads/[id]/route';
import { POST as submitLead, GET as getLeads } from '../app/api/leads/route';
import { PATCH as updateAgency } from '../app/api/agency/route';
import { GET as getAssignment } from '../app/api/agency/assignment/route';
import { POST as claimRecord } from '../app/api/agency/claim/route';
import { GET as getBriefing } from '../app/api/briefing/route';
import { GET as getRecent } from '../app/api/recent/route';
import { GET as getAttention, PATCH as acknowledgeAttention } from '../app/api/leads/attention/route';
import { GET as getDirectory } from '../app/api/clients/directory/route';
import { GET as getQuotes, PATCH as updateQuote } from '../app/api/quote-options/route';
import { GET as getAccountContext } from '../app/api/clients/[clientId]/context/route';
import { GET as getInsuredAssets } from '../app/api/policies/insured-assets/route';
import { GET as getPolicyHistory } from '../app/api/policies/history/route';
import { GET as getPlacementDocuments, POST as addPlacementDocument } from '../app/api/placement-documents/route';

vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./api-auth', () => ({ getApiSession: vi.fn(), requireApiSession: vi.fn(), apiActorName: () => 'Test agent' }));

const leadId = '039d0052-4587-4bb9-9f0b-d5b92407f58c';
const itemId = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const now = '2026-10-31T16:30:00.000Z';
const user: User = { id: itemId, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: now };
const teamAccess = { mode: 'restricted' as const, grants: {
  'tasks.view': 'agency', 'tasks.edit': 'agency',
} };
const calls: Array<{ url: URL; method: string; body: Record<string, unknown> | null }> = [];
let respond: (url: URL, method: string, body: Record<string, unknown> | null) => Response;

function json(data: unknown, status = 200, count?: number): Response {
  return new Response(JSON.stringify(data), { status, headers: {
    'Content-Type': 'application/json', ...(count === undefined ? {} : { 'Content-Range': `0-0/${count}` }),
  } });
}

function request(path: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  });
}

beforeEach(() => {
  calls.length = 0;
  respond = () => json({ message: 'Unexpected test database request' }, 500);
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ url, method, body });
    return respond(url, method, body);
  };
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    global: { fetch: fetcher }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }));
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess });
  vi.mocked(requireApiSession).mockResolvedValue(null);
});

describe('Workspace route contracts', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('preserves omitted quote details and permits explicit clearing', async () => {
    respond = (url, _method, body) => url.pathname.endsWith('/clients')
      ? json({ id: leadId, full_name: 'Synthetic account' })
      : json({ ...body, id: itemId, client_id: leadId });
    const body = { id: itemId, expected_updated_at: now, carrier: 'Example', line_of_business: 'Auto',
      premium: 100, status: 'draft' };
    const path = `/api/quote-options?record_type=client&record_id=${leadId}`;
    expect((await updateQuote(request(path, 'PATCH', body))).status).toBe(200);
    expect(calls.at(-1)?.body).not.toHaveProperty('details');
    expect((await updateQuote(request(path, 'PATCH', { ...body, details: {} }))).status).toBe(200);
    expect(calls.at(-1)?.body).toMatchObject({ details: {} });
    expect((await updateQuote(request(path, 'PATCH', { ...body, details: { Vehicles: 'Synthetic car' } }))).status).toBe(200);
    expect(calls.at(-1)?.body).toMatchObject({ details: { Vehicles: 'Synthetic car' } });
  });

  it('uses the scoped personal task list, including authorized check-ins', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.view': 'self' } } });
    respond = () => json([], 200, 0);
    const response = await getTasks(request('/api/tasks?status=open&limit=10&offset=10'));
    expect(response.status).toBe(200);
    expect(calls[0].url.pathname).toBe('/rest/v1/rpc/team_self_workspace_tasks');
    expect(calls[0].body).toEqual({ p_actor: user.id });
    expect(calls[0].url.searchParams.get('status')).toBe('eq.open');
    calls.length = 0;
    expect((await getTasks(request('/api/tasks?count=true'))).status).toBe(200);
    expect(calls[0].method).toBe('HEAD');
    expect(calls[0].url.searchParams.get('p_actor')).toBe(user.id);
  });

  it('allows an unassigned personal task without task-assignment permission', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.edit': 'self' } } });
    respond = (_url, _method, body) => json({ ...body }, 201);
    const response = await addTask(request('/api/tasks', 'POST', { subject: 'Follow up', assignee: null }));
    expect(response.status).toBe(201);
    expect(calls[0].body).toMatchObject({ assignee: null, created_by_user_id: user.id });
  });

  it.each(['self', 'agency'])('requires assignment permission for a named assignee at %s task scope', async (scope) => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.edit': scope } } });
    respond = () => json({ email: 'self@example.test' });
    const response = await addTask(request('/api/tasks', 'POST', { subject: 'Follow up', assignee: 'Another member' }));
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(1);
  });

  it('lets a member assign a new task to themselves without team assignment access', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.edit': 'self' } } });
    respond = (url, _method, body) => url.pathname.endsWith('/agency_members')
      ? json({ email: 'self@example.test' }) : json({ ...body }, 201);
    const response = await addTask(request('/api/tasks', 'POST', { subject: 'Follow up', assignee: 'self@example.test' }));
    expect(response.status).toBe(201);
    expect(calls.at(-1)?.body).toMatchObject({ assignee: 'self@example.test' });
  });

  it('restricts the task assignment directory to self without assignment permission', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.view': 'self', 'tasks.edit': 'self' } } });
    respond = () => json([{ user_id: user.id, email: 'self@example.test', team_name: 'Self' }]);
    const response = await getTasks(request('/api/tasks?assignees=true'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ can_assign: false });
    expect(calls[0].url.searchParams.get('user_id')).toBe(`eq.${user.id}`);
  });

  it('lists active members for an authorized task assigner', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.view': 'agency', 'tasks.edit': 'agency', 'tasks.assign': 'agency' } } });
    respond = () => json([{ user_id: user.id, email: 'self@example.test', team_name: 'Self' }]);
    const response = await getTasks(request('/api/tasks?assignees=true'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ can_assign: true });
    expect(calls[0].url.searchParams.get('active')).toBe('eq.true');
    expect(calls[0].url.searchParams.has('user_id')).toBe(false);
  });

  it.each([true, false])('allows personal task edits only when the assignee matches: %s', async (matches) => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.edit': 'self' } } });
    respond = (url, method, body) => url.pathname.endsWith('/rpc/task_is_personal_assignee')
      ? json(matches)
      : method === 'PATCH' ? json({ id: itemId, ...body })
        : json({ id: itemId, created_by_user_id: leadId, assignee: 'self@example.test', related_type: null, related_id: null, account_id: null });
    const response = await changeTask(request('/api/tasks', 'PATCH', { id: itemId, status: 'completed' }));
    expect(response.status).toBe(matches ? 200 : 403);
    expect(calls.some((call) => call.method === 'PATCH')).toBe(matches);
  });
  it('allows a named assignee with explicit task-assignment permission', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
      'tasks.edit': 'agency', 'tasks.assign': 'agency',
    } } });
    respond = (_url, _method, body) => json({ ...body }, 201);
    const response = await addTask(request('/api/tasks', 'POST', { subject: 'Follow up', assignee: 'Another member' }));
    expect(response.status).toBe(201);
    expect(calls[0].body).toMatchObject({ assignee: 'Another member' });
  });

  it('uses the database-assigned task scope instead of collecting record IDs', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'tasks.view': 'assigned' } } });
    respond = () => json([], 200, 0);
    const response = await getTasks(request('/api/tasks?status=open'));
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/rest/v1/rpc/team_assigned_workspace_tasks');
    expect(calls[0].body).toEqual({ p_actor: user.id, p_include_archived: false });
    expect(calls[0].url.searchParams.get('status')).toBe('eq.open');
    calls.length = 0;
    expect((await getTasks(request('/api/tasks?count=true'))).status).toBe(200);
    expect(calls[0].method).toBe('HEAD');
    expect(calls[0].url.searchParams.get('p_actor')).toBe(user.id);
  });

  it('requires calendar access before changing an appointment-linked task status', async () => {
    respond = (url) => url.pathname.endsWith('/tasks')
      ? json({ id: itemId, event_id: leadId, related_type: 'event', related_id: leadId })
      : json({ code: '42501', message: 'Calendar access required' }, 403);
    const response = await changeTask(request('/api/tasks', 'PATCH', { id: itemId, status: 'completed' }));
    expect(response.status).toBe(403);
    expect(calls.map((call) => call.url.pathname)).toEqual([
      '/rest/v1/tasks', '/rest/v1/rpc/assert_team_calendar_access',
    ]);
  });

  it('lets authorized website pushes fill receipt-linked leads without replacing producer edits', async () => {
    vi.stubEnv('WEBSITE_SYNC_TOKEN', 'website-test-token');
    respond = (url, method) => {
      if (url.pathname.endsWith('/website_submission_receipts_for')) return json([{ position: 0, lead_id: leadId }]);
      if (url.pathname.endsWith('/leads') && method === 'GET') return json({ id: leadId, address: 'Producer address', zip: null });
      if (url.pathname.endsWith('/leads') && method === 'PATCH') return new Response(null, { status: 204 });
      return json({ message: 'Unexpected request' }, 500);
    };
    const response = await submitLead(new NextRequest('http://localhost:3000/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer website-test-token' },
      body: JSON.stringify({ full_name: 'Synthetic lead', pipeline_push: true, submission_id: 'synthetic', address: 'Website address', zip: '85001' }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: leadId, duplicate: true, updatedFields: ['zip'] });
    const update = calls.find((call) => call.method === 'PATCH');
    expect(update?.body).toEqual({ zip: '85001' });
    expect(update?.url.searchParams.get('id')).toBe(`eq.${leadId}`);
  });

  it('does not refill duplicate submissions without authorization or recreate deleted receipt-linked leads', async () => {
    vi.stubEnv('WEBSITE_SYNC_TOKEN', 'website-test-token');
    for (const receiptId of [leadId, null]) {
      calls.length = 0;
      respond = () => json([{ position: 0, lead_id: receiptId }]);
      const response = await submitLead(request('/api/leads', 'POST', { full_name: 'Synthetic lead', pipeline_push: true }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ id: receiptId, duplicate: true });
      expect(calls).toHaveLength(1);
      expect(calls[0].url.pathname).toContain('/rpc/website_submission_receipts_for');
    }
  });

  it('authenticates placement documents and policy history before queries', async () => {
    const denied = NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    vi.mocked(getApiSession).mockResolvedValue({ user: null, error: denied });
    vi.mocked(requireApiSession).mockResolvedValue(denied);
    expect((await getPolicyHistory(request(`/api/policies/history?account_id=${leadId}&id=${itemId}`))).status).toBe(401);
    expect((await getPlacementDocuments(request(`/api/placement-documents?account_id=${leadId}&type=policy&id=${itemId}`))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('preserves bigint policy history cursors and checks account ownership', async () => {
    respond = (url) => url.pathname.endsWith('/policies') ? json({ id: itemId })
      : json([{ id: '9007199254740993', event: 'updated' }]);
    const response = await getPolicyHistory(request(`/api/policies/history?account_id=${leadId}&id=${itemId}&before_id=9007199254740994`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([{ id: '9007199254740993' }]);
    expect(calls[0].url.searchParams.get('client_id')).toBe(`eq.${leadId}`);
    expect(calls[1].url.searchParams.get('id')).toBe('lt.9007199254740994');
    expect(calls[1].url.searchParams.get('select')).toContain('id::text');
    calls.length = 0;
    expect((await getPolicyHistory(request(`/api/policies/history?account_id=${leadId}&id=${itemId}&before_id=9223372036854775808`))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('never exposes history or document links for a policy on another account', async () => {
    respond = () => json(null);
    expect((await getPolicyHistory(request(`/api/policies/history?account_id=${leadId}&id=${itemId}`))).status).toBe(404);
    expect((await getPlacementDocuments(request(`/api/placement-documents?account_id=${leadId}&type=policy&id=${itemId}`))).status).toBe(404);
    expect(calls.every((call) => call.url.pathname.endsWith('/policies'))).toBe(true);
  });

  it('paginates document links and attaches with server operator identity', async () => {
    respond = (url) => url.pathname.endsWith('/policies') ? json({ id: itemId }) : json([]);
    const endpoint = `/api/placement-documents?account_id=${leadId}&type=policy&id=${itemId}`;
    expect((await getPlacementDocuments(request(`${endpoint}&page=2`))).status).toBe(200);
    expect(calls[1].url.searchParams.get('offset')).toBe('200');
    expect(calls[1].url.searchParams.get('policy_id')).toBe(`eq.${itemId}`);
    expect((await addPlacementDocument(request(endpoint, 'POST', { file_id: itemId, actor: 'Spoofed actor' }))).status).toBe(201);
    expect(calls.at(-1)?.body).toMatchObject({ p_actor: 'Test agent', p_account_id: leadId, p_policy_id: itemId, p_quote_id: null, p_file_id: itemId });
  });

  it('surfaces document and history database failures without returning empty success', async () => {
    respond = (url) => url.pathname.endsWith('/policies') ? json({ id: itemId }) : json({ message: 'Database unavailable' }, 500);
    expect((await getPolicyHistory(request(`/api/policies/history?account_id=${leadId}&id=${itemId}`))).status).toBe(500);
    expect((await getPlacementDocuments(request(`/api/placement-documents?account_id=${leadId}&type=policy&id=${itemId}`))).status).toBe(500);
  });
  it('requires authentication before reading policy insured-asset choices', async () => {
    vi.mocked(requireApiSession).mockResolvedValue(NextResponse.json({ message: 'Unauthorized' }, { status: 401 }));
    expect((await getInsuredAssets(request(`/api/policies/insured-assets?account_id=${leadId}`))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('limits policy schedule candidates to active assets on the selected account', async () => {
    respond = (url) => url.pathname.endsWith('/clients')
      ? json({ id: leadId }) : json([{ id: itemId, title: 'Truck', asset_type: 'vehicle' }]);
    const response = await getInsuredAssets(request(`/api/policies/insured-assets?account_id=${leadId}`));
    expect(response.status).toBe(200);
    const result = calls.find((call) => call.url.pathname.endsWith('/client_assets'))!;
    expect(result.url.searchParams.get('client_id')).toBe(`eq.${leadId}`);
    expect(result.url.searchParams.get('archived_at')).toBe('is.null');
    expect(result.url.searchParams.get('asset_type')).toBe('neq.note');
  });

  it('paginates account insured-asset choices and rejects invalid pages', async () => {
    respond = (url) => url.pathname.endsWith('/clients') ? json({ id: leadId }) : json([]);
    expect((await getInsuredAssets(request(`/api/policies/insured-assets?account_id=${leadId}&page=2`))).status).toBe(200);
    const assetsCall = calls.find((call) => call.url.pathname.endsWith('/client_assets'))!;
    expect(assetsCall.url.searchParams.get('offset')).toBe('200');
    expect(assetsCall.url.searchParams.get('limit')).toBe('100');
    calls.length = 0;
    expect((await getInsuredAssets(request(`/api/policies/insured-assets?account_id=${leadId}&page=-1`))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('returns selected policy schedule snapshots with exact policy context', async () => {
    const scheduleAsset = { id: 'a7fe12d8-a8bc-4f0c-aeab-3c800d246124', asset_id: itemId, snapshot: { title: 'Truck 1' } };
    respond = (url) => {
      if (url.pathname.endsWith('/policies') && url.searchParams.get('id') === `eq.${itemId}`) return json({ id: itemId, client_id: leadId });
      if (url.pathname.endsWith('/policy_insured_assets')) return json([scheduleAsset]);
      return json([]);
    };
    const response = await getAccountContext(request(`/api/clients/${leadId}/context?type=policy&id=${itemId}`), { params: Promise.resolve({ clientId: leadId }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ record: { insured_asset_schedule: [scheduleAsset] } });
    expect(calls.find((call) => call.url.pathname.endsWith('/policy_insured_assets'))?.url.searchParams.get('policy_id')).toBe(`eq.${itemId}`);
  });

  it('loads prior policy term only from the same account', async () => {
    const priorId = 'c3db2f75-a682-4d14-8c76-693b4f123456';
    respond = (url) => {
      if (url.pathname.endsWith('/policy_insured_assets')) return json([]);
      if (url.pathname.endsWith('/policy_confirmation_evidence')) return json(null);
      if (url.pathname.endsWith('/policies') && url.searchParams.has('prior_policy_id')) return json([]);
      if (url.pathname.endsWith('/policies') && url.searchParams.get('id') === `eq.${itemId}`) {
        return json({ id: itemId, client_id: leadId, prior_policy_id: priorId, policy_number: 'NEW-1' });
      }
      if (url.pathname.endsWith('/policies')) {
        return json({ id: priorId, client_id: leadId, policy_number: 'OLD-1', status: 'expired' });
      }
      return json({ message: 'Unexpected request' }, 500);
    };
    const response = await getAccountContext(request(`/api/clients/${leadId}/context?type=policy&id=${itemId}`), { params: Promise.resolve({ clientId: leadId }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ record: { related_prior_term: { id: priorId, policy_number: 'OLD-1' } } });
    const policyCalls = calls.filter((call) => call.url.pathname.endsWith('/policies'));
    expect(policyCalls).toHaveLength(3);
    const priorCall = policyCalls.find((call) => call.url.searchParams.get('id') === `eq.${priorId}`)!;
    expect(priorCall.url.searchParams.get('client_id')).toBe(`eq.${leadId}`);
  });

  it('does not expose a prior policy from another account', async () => {
    const otherAccount = 'b87952de-6c8c-4c0d-a5ef-2a7f8054dbad';
    const priorId = 'c3db2f75-a682-4d14-8c76-693b4f123456';
    respond = (url) => {
      if (url.pathname.endsWith('/policy_insured_assets')) return json([]);
      if (url.pathname.endsWith('/policies') && url.searchParams.get('id') === `eq.${itemId}`) {
        return json({ id: itemId, client_id: leadId, prior_policy_id: priorId });
      }
      return json(null);
    };
    const response = await getAccountContext(request(`/api/clients/${leadId}/context?type=policy&id=${itemId}`), { params: Promise.resolve({ clientId: leadId }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ record: { related_prior_term: null } });
    const priorCall = calls.find((call) => call.url.pathname.endsWith('/policies') && call.url.searchParams.get('id') === `eq.${priorId}`)!;
    expect(priorCall.url.searchParams.get('client_id')).toBe(`eq.${leadId}`);
    expect(priorCall.url.searchParams.get('client_id')).not.toBe(`eq.${otherAccount}`);
  });

  it('requires authentication before quote history access', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user: null, error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) });
    expect((await getQuotes(request(`/api/quote-options?record_type=client&record_id=${leadId}&history_quote_id=${itemId}`))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('loads only the selected account quote history using a lossless descending cursor', async () => {
    respond = (url) => {
      if (url.pathname.endsWith('/clients')) return json({ id: leadId, full_name: 'Account' });
      if (url.pathname.endsWith('/quote_options')) return json({ id: itemId });
      return json([{ id: '9007199254740993', quote_id: itemId, snapshot: { status: 'draft' } }]);
    };
    const response = await getQuotes(request(`/api/quote-options?record_type=client&record_id=${leadId}&history_quote_id=${itemId}&before_id=9007199254740994`));
    expect(response.status).toBe(200);
    expect((await response.json())[0].id).toBe('9007199254740993');
    const quote = calls.find((call) => call.url.pathname.endsWith('/quote_options'))!;
    expect(quote.url.searchParams.get('client_id')).toBe(`eq.${leadId}`);
    const history = calls.find((call) => call.url.pathname.endsWith('/quote_option_history'))!;
    expect(history.url.searchParams.get('quote_id')).toBe(`eq.${itemId}`);
    expect(history.url.searchParams.get('id')).toBe('lt.9007199254740994');
    expect(history.url.searchParams.get('select')).toContain('id::text');
    expect(history.url.searchParams.get('order')).toBe('id.desc');
    expect(history.url.searchParams.get('limit')).toBe('100');
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it('resolves linked leads to their canonical account for quote history', async () => {
    respond = (url) => {
      if (url.pathname.endsWith('/leads')) return json({ id: leadId, full_name: 'Lead', account_id: leadId });
      if (url.pathname.endsWith('/quote_options')) return json({ id: itemId });
      return json([]);
    };
    expect((await getQuotes(request(`/api/quote-options?record_type=lead&record_id=${leadId}&history_quote_id=${itemId}`))).status).toBe(200);
    expect(calls.find((call) => call.url.pathname.endsWith('/quote_options'))?.url.searchParams.get('client_id')).toBe(`eq.${leadId}`);
  });

  it('does not query history for a quote outside the selected account or an unlinked lead', async () => {
    respond = (url) => url.pathname.endsWith('/leads') || url.pathname.endsWith('/clients')
      ? json({ id: leadId, full_name: 'Record', account_id: null }) : json(null);
    for (const type of ['client', 'lead']) {
      expect((await getQuotes(request(`/api/quote-options?record_type=${type}&record_id=${leadId}&history_quote_id=${itemId}`))).status).toBe(404);
    }
    expect(calls.some((call) => call.url.pathname.endsWith('/quote_option_history'))).toBe(false);
  });

  it('rejects malformed quote history IDs and out-of-range cursors', async () => {
    respond = () => json({ id: leadId, full_name: 'Account' });
    for (const query of ['history_quote_id=invalid', ...['0', '-1', '1.5', 'abc', '9223372036854775808'].map((cursor) => `history_quote_id=${itemId}&before_id=${cursor}`)]) {
      expect((await getQuotes(request(`/api/quote-options?record_type=client&record_id=${leadId}&${query}`))).status).toBe(400);
    }
    expect(calls.some((call) => call.url.pathname.endsWith('/quote_option_history'))).toBe(false);
  });

  it('reports history query failure rather than an empty successful history', async () => {
    respond = (url) => {
      if (url.pathname.endsWith('/clients')) return json({ id: leadId, full_name: 'Account' });
      if (url.pathname.endsWith('/quote_options')) return json({ id: itemId });
      return json({ message: 'History temporarily unavailable' }, 500);
    };
    const response = await getQuotes(request(`/api/quote-options?record_type=client&record_id=${leadId}&history_quote_id=${itemId}`));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ message: 'Something went wrong. Please try again, and contact your administrator if it keeps happening.' });
  });

  it('limits the leads list to the signed-in producer or CSR and rejects unknown owner views', async () => {
    respond = () => json([]);
    expect((await getLeads(request('/api/leads?owner=mine&status=open'))).status).toBe(200);
    expect(calls.at(-1)?.url.searchParams.get('or')).toBe(`(agent_user_id.eq.${itemId},csr_user_id.eq.${itemId})`);
    expect((await getLeads(request('/api/leads?owner=unassigned'))).status).toBe(200);
    expect(calls.at(-1)?.url.searchParams.get('agent_user_id')).toBe('is.null');
    expect((await getLeads(request('/api/leads'))).status).toBe(200);
    expect(calls.at(-1)?.url.searchParams.has('or')).toBe(false);
    expect((await getLeads(request('/api/leads?owner=me'))).status).toBe(400);
  });

  it('assigns CSR and producer independently of the sender-profile feature flag', async () => {
    vi.stubEnv('CRM_MULTI_AGENT_ENABLED', 'false');
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
    respond = (url) => url.pathname.includes('/rpc/') ? json(null) : json({ user_id: itemId, email: 'a@example.com', role: 'owner', active: true });
    const assign = (slot?: string) => updateAgency(request('/api/agency', 'PATCH', {
      action: 'assign', record_type: 'client', record_id: leadId, user_id: itemId, ...(slot ? { slot } : {}),
    }));
    expect((await assign('csr')).status).toBe(200);
    expect(calls.at(-1)?.url.pathname).toMatch(/assign_agency_csr$/);
    expect((await assign()).status).toBe(200);
    expect(calls.at(-1)?.url.pathname).toMatch(/assign_agency_agent$/);
    expect((await assign('owner')).status).toBe(400);
  });

  it('loads account assignment when the unrelated sender flag is disabled and enforces assignment permission', async () => {
    vi.stubEnv('CRM_MULTI_AGENT_ENABLED', 'false');
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: { 'accounts.assign': 'agency' } } });
    let clientReads = 0;
    respond = (url) => {
      if (url.pathname.endsWith('/agency_members')) return json([{ user_id: itemId, email: 'a@example.com', team_name: 'Agent', active: true }]);
      if (url.pathname.endsWith('/clients')) return json(++clientReads === 1 ? { id: leadId, full_name: 'Account' } : { agent_user_id: itemId, csr_user_id: null });
      return json(null);
    };
    const path = `/api/agency/assignment?record_type=client&record_id=${leadId}`;
    const response = await getAssignment(request(path));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ can_assign: true, agent_user_id: itemId });
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {} } });
    expect((await getAssignment(request(path))).status).toBe(403);
  });

  it('claims an unassigned record once and reports a lost race clearly', async () => {
    vi.stubEnv('CRM_MULTI_AGENT_ENABLED', 'true');
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'legacy' } });
    respond = (url) => url.pathname.endsWith('/agency_members') ? json({ user_id: itemId, email: 'a@example.com', role: 'agent', active: true })
      : json(null);
    const claim = (body: unknown) => claimRecord(request('/api/agency/claim', 'POST', body));
    expect((await claim({ record_type: 'lead', record_id: leadId })).status).toBe(200);
    expect(calls.at(-1)?.url.pathname).toMatch(/claim_agency_record$/);
    expect(calls.at(-1)?.body).toMatchObject({ p_actor: itemId, p_type: 'lead', p_record: leadId });
    respond = (url) => url.pathname.endsWith('/agency_members') ? json({ user_id: itemId, email: 'a@example.com', role: 'agent', active: true })
      : json({ code: '23505', message: 'already' }, 409);
    const lost = await claim({ record_type: 'client', record_id: leadId });
    expect(lost.status).toBe(409);
    expect((await lost.json()).message).toMatch(/already claimed/);
    expect((await claim({ record_type: 'deal', record_id: leadId })).status).toBe(400);
  });

  it('requires authentication before directory access', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user: null, error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) });
    expect((await getDirectory(request('/api/clients/directory'))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('shows every account by default and filters to the signed-in producer or CSR on request', async () => {
    const other = '7d1f3d4a-1111-4222-8333-444455556666';
    const account = (id: string, producer: string | null, csr: string | null) => ({
      id, full_name: id, email: null, phone: null, address: null, account_type: null, assigned_producer: null,
      agent_user_id: producer, csr_user_id: csr, created_at: now,
    });
    respond = (url) => url.pathname.endsWith('/clients')
      ? json([account('own-producer', itemId, null), account('own-csr', other, itemId), account('other', other, null), account('pool', null, null)])
      : url.pathname.endsWith('/agency_members') ? json([{ user_id: itemId, email: 'me@example.com', team_name: 'Me' }, { user_id: other, email: 'other@example.com', team_name: null }])
        : json([]);
    const ids = async (owner: string): Promise<string[]> =>
      (await (await getDirectory(request(`/api/clients/directory?owner=${owner}`))).json()).items.map((item: { id: string }) => item.id).sort();
    expect(await ids('all')).toEqual(['other', 'own-csr', 'own-producer', 'pool']);
    expect(await ids('mine')).toEqual(['own-csr', 'own-producer']);
    expect(await ids('unassigned')).toEqual(['pool']);
    const mine = (await (await getDirectory(request('/api/clients/directory?owner=mine&q=own-csr'))).json()).items[0];
    expect(mine).toMatchObject({ producer_label: 'other@example.com', csr_label: 'Me' });
    expect((await getDirectory(request('/api/clients/directory?owner=everyone'))).status).toBe(400);
  });

  it('rejects invalid directory filters and pages before querying', async () => {
    expect((await getDirectory(request('/api/clients/directory?filter=invalid'))).status).toBe(400);
    expect((await getDirectory(request('/api/clients/directory?page=-1'))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('paginates beyond a full database batch and searches accounts past the first hundred', async () => {
    respond = (url) => {
      if (!url.pathname.endsWith('/clients')) return json([]);
      const offset = Number(url.searchParams.get('offset') ?? '0');
      return json(Array.from({ length: offset === 0 ? 500 : 1 }, (_, index) => ({
        id: `account-${offset + index}`, full_name: `Account ${offset + index}`, email: null, phone: null,
        address: null, account_type: null, assigned_producer: null, created_at: now,
      })));
    };
    const response = await getDirectory(request('/api/clients/directory?q=Account%20500'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ total: 1, page: 0, page_size: 25, items: [{ id: 'account-500' }] });
    expect(calls.filter((call) => call.url.pathname.endsWith('/clients'))).toHaveLength(2);
  });

  it('requires authentication before any asset database access', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user: null, error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) });
    expect((await addAsset(request(`/api/record-assets?record_type=lead&record_id=${leadId}`, 'POST', {}))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('treats reordered JSONB keys as the same retried asset', async () => {
    respond = (url, method) => {
      if (url.pathname.endsWith('/leads')) return json({ id: leadId, full_name: 'Leo', account_id: null });
      if (method === 'POST') return json({ code: '23505', message: 'Existing save id' }, 409);
      return json({ id: itemId, title: 'Truck 1', asset_type: 'vehicle', metadata: { source: 'client_reported', details: { model: 'F-150', make: 'Ford' } } });
    };
    const response = await addAsset(request(`/api/record-assets?record_type=lead&record_id=${leadId}`, 'POST', {
      id: itemId, title: 'Truck 1', asset_type: 'vehicle', details: { make: 'Ford', model: 'F-150' }, source: 'client_reported',
    }));
    expect(response.status).toBe(200);
    expect((await response.json()).id).toBe(itemId);
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
  });

  it('does not accept a different asset as an idempotent retry', async () => {
    respond = (url, method) => {
      if (url.pathname.endsWith('/leads')) return json({ id: leadId, full_name: 'Leo', account_id: null });
      if (method === 'POST') return json({ code: '23505', message: 'Existing save id' }, 409);
      return json({ id: itemId, title: 'A different truck', asset_type: 'vehicle', metadata: { source: 'client_reported', details: {} } });
    };
    expect((await addAsset(request(`/api/record-assets?record_type=lead&record_id=${leadId}`, 'POST', {
      id: itemId, title: 'Truck 1', asset_type: 'vehicle', details: {}, source: 'client_reported',
    }))).status).toBe(409);
  });

  it('reports a stale asset edit instead of overwriting it', async () => {
    respond = (url, method) => {
      if (url.pathname.endsWith('/leads')) return json({ id: leadId, full_name: 'Leo', account_id: null });
      return json(method === 'PATCH' ? [] : { id: itemId, metadata: {} });
    };
    expect((await changeAsset(request(`/api/record-assets?record_type=lead&record_id=${leadId}`, 'PATCH', {
      id: itemId, action: 'archive', expected_updated_at: now,
    }))).status).toBe(409);
  });

  it('rejects an invalid reminder before attempting to save a note', async () => {
    respond = () => json({ id: leadId, full_name: 'Leo', account_id: null });
    const response = await addNote(request('/api/interactions', 'POST', {
      lead_id: leadId, content: 'Three trucks.', reminder: { subject: 'Request VINs', due_date: '2026-02-30T10:00:00Z' },
    }));
    expect(response.status).toBe(400);
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  it('saves note and named reminder through one atomic RPC', async () => {
    respond = (url) => url.pathname.endsWith('/leads')
      ? json({ id: leadId, full_name: 'Leo', account_id: null })
      : json({ note: { id: itemId, content: 'Three trucks.' }, reminder: { id: itemId, kind: 'reminder' } });
    const response = await addNote(request('/api/interactions', 'POST', {
      id: itemId, lead_id: leadId, content: 'Three trucks.', note_type: 'call',
      reminder: { subject: 'Request VINs', due_date: '2026-10-31T09:30:00-07:00', priority: 'high' },
    }));
    expect(response.status).toBe(201);
    const rpc = calls.find((call) => call.url.pathname.endsWith('/rpc/save_note_with_reminder'));
    expect(rpc?.body?.p_reminder).toEqual({ subject: 'Leo: Request VINs', due_date: now, priority: 'high' });
    expect(rpc?.body?.p_client_id).toBeNull();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
  });

  it('requires a last-loaded timestamp for a note edit', async () => {
    expect((await changeNote(request('/api/interactions', 'PATCH', { id: itemId, content: 'New text' }))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('returns the exact task count, not the capped sample length', async () => {
    respond = () => json([], 200, 1234);
    const response = await getTasks(request('/api/tasks?status=open&count=true&limit=20'));
    expect(await response.json()).toEqual({ count: 1234 });
    expect(calls[0].method).toBe('HEAD');
  });

  it('uses the agency timezone for the task due-today boundary', async () => {
    const timezone = 'America/New_York';
    const now = new Date();
    respond = (url) => url.pathname.endsWith('/outreach_settings') ? json({ timezone }) : json([], 200, 7);
    const response = await getTasks(request('/api/tasks?due=today&count=true'));
    expect(response.status).toBe(200);
    const taskQuery = calls.find((call) => call.url.pathname.endsWith('/active_workspace_tasks'));
    expect(taskQuery?.url.searchParams.get('due_date')).toBe(`lt.${endOfAgencyDay(now, timezone).toISOString()}`);
  });

  it('keeps edited task actions attached to the real lead name', async () => {
    respond = (url, method, body) => {
      if (url.pathname.endsWith('/leads')) return json({ id: leadId, full_name: 'Leo', account_id: null });
      if (method === 'PATCH') return json({ id: itemId, ...body });
      return json({ id: itemId, related_type: 'lead', related_id: leadId, kind: 'reminder' });
    };
    const response = await changeTask(request('/api/tasks', 'PATCH', { id: itemId, subject: 'Request roof details' }));
    expect(response.status).toBe(200);
    expect((await response.json()).subject).toBe('Leo: Request roof details');
  });

  it('reads profile and acknowledgment IDs from one snapshot RPC', async () => {
    respond = () => json({ id: leadId, form_payload: { message: 'Current answers' }, intake_event_ids: [itemId] });
    const response = await getLead(request(`/api/leads/${leadId}`), { params: Promise.resolve({ id: leadId }) });
    expect(response.status).toBe(200);
    expect((await response.json()).intake_event_ids).toEqual([itemId]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/rest/v1/rpc/lead_profile_snapshot');
  });

  it('rejects an invalid lead id without database access', async () => {
    expect((await getLead(request('/api/leads/not-a-uuid'), { params: Promise.resolve({ id: 'not-a-uuid' }) })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('returns every unreviewed event across pages without an age cutoff', async () => {
    respond = (url) => {
      const length = url.searchParams.get('offset') === '100' ? 2 : 100;
      return json(Array.from({ length }, (_, index) => ({
        id: `${url.searchParams.get('offset') ?? '0'}-${index}`, lead_id: leadId,
        submitted_at: '2026-01-01T10:00:00Z', received_at: '2026-01-01T10:01:00Z', time_basis: 'submitted', snapshot: {},
        leads: { full_name: 'Leo', line_of_business: 'Commercial', account_id: null, industry: 'retail' },
      })));
    };
    const response = await getAttention(request('/api/leads/attention'));
    expect((await response.json()).leads).toHaveLength(102);
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => !call.url.searchParams.has('submitted_at'))).toBe(true);
    expect(calls.every((call) => call.url.searchParams.get('leads.archived_at') === 'is.null')).toBe(true);
    expect(calls.every((call) => call.url.searchParams.get('select')?.includes('leads!inner'))).toBe(true);
  });
  it('acknowledges a deduplicated set of events atomically', async () => {
    respond = () => json(1);
    const response = await acknowledgeAttention(request('/api/leads/attention', 'PATCH', { ids: [itemId, itemId], action: 'opened' }));
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/rest/v1/rpc/acknowledge_intake_events');
    expect(calls[0].body?.p_ids).toEqual([itemId]);
  });
});

describe('No-AI dashboard accuracy', () => {
  it('uses current due instants and exact briefing counts', async () => {
    respond = (url, method) => {
      if (url.pathname.endsWith('/outreach_settings')) return json({ timezone: 'America/Phoenix' });
      if (url.pathname.endsWith('/tasks')) return json([{ id: itemId, subject: 'Leo: request VINs' }], 200, url.searchParams.getAll('due_date').length === 1 ? 9 : 12);
      return json([], 200, method === 'HEAD' ? 0 : undefined);
    };
    const response = await getBriefing(request('/api/briefing'));
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(result.overdue_tasks).toBe(9);
    expect(result.today_tasks_count).toBe(12);
    expect(result.today_tasks).toHaveLength(1);
    expect(calls.every((call) => call.url.hostname === 'example.supabase.co')).toBe(true);
    const overdueQuery = calls.find((call) => call.url.pathname.endsWith('/tasks') && call.url.searchParams.getAll('due_date').length === 1);
    const dueInstant = overdueQuery?.url.searchParams.get('due_date')?.slice(3);
    expect(dueInstant && Math.abs(Date.now() - new Date(dueInstant).getTime())).toBeLessThan(10000);
  });

  it('queries briefing tasks using the agency local-day boundaries', async () => {
    const timezone = 'America/New_York';
    const now = new Date();
    respond = (url) => url.pathname.endsWith('/outreach_settings') ? json({ timezone })
      : url.pathname.endsWith('/tasks') ? json([], 200, 0) : json([], 200, 0);
    const response = await getBriefing(request('/api/briefing'));
    expect(response.status).toBe(200);
    const todayQuery = calls.find((call) => call.url.pathname.endsWith('/tasks') && call.url.searchParams.getAll('due_date').length === 2);
    expect(todayQuery?.url.searchParams.get('due_date')).toBe(`gte.${startOfAgencyDay(now, timezone).toISOString()}`);
    expect(todayQuery?.url.searchParams.getAll('due_date')[1]).toBe(`lt.${endOfAgencyDay(now, timezone).toISOString()}`);
  });

  it('surfaces a briefing database failure, not an all-clear summary', async () => {
    respond = (url) => url.pathname.endsWith('/outreach_settings') ? json({ timezone: 'America/Phoenix' })
      : url.pathname.endsWith('/tasks') ? json({ code: 'XX000', message: 'Task query unavailable' }, 500) : json([], 200, 0);
    const response = await getBriefing(request('/api/briefing'));
    expect(response.status).toBe(500);
    expect((await response.json()).message).toBe('Something went wrong. Please try again, and contact your administrator if it keeps happening.');
  });

  it('timestamps completed work using the real audit event', async () => {
    respond = (url) => {
      if (url.pathname.endsWith('/client_activities')) return json([{ id: itemId, lead_id: leadId, client_id: null, activity_type: 'task_completed', title: 'Task completed: Request VIN', occurred_at: now }]);
      if (url.pathname.endsWith('/leads') && url.searchParams.has('id')) return json([{ id: leadId, full_name: 'Leo' }]);
      return json([]);
    };
    const response = await getRecent(request('/api/recent'));
    const result = await response.json();
    expect(result).toContainEqual(expect.objectContaining({ type: 'Task Done', touchedAt: now, href: `/leads?lead=${leadId}` }));
    expect(calls.some((call) => call.url.pathname.endsWith('/tasks'))).toBe(false);
  });
});
