import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { GET, POST, DELETE } from '../app/api/leads/[id]/documents/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { issueUploadConfirmation } from './account-upload-access';
import type { RequestAccess } from './team-request-access';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
afterEach(() => vi.unstubAllEnvs());
const lead = '10000000-0000-4000-8000-000000000001', actor = '10000000-0000-4000-8000-000000000002', file = '10000000-0000-4000-8000-000000000003';
const path = `leads/${lead}/${file}/Declaration.pdf`;
const row = { id: file, lead_id: lead, file_name: 'Declaration.pdf', content_type: 'application/pdf', file_size: 4, storage_path: path, uploaded_at: '2026-01-01T00:00:00Z' };
let calls: Array<{ url: URL; method: string; body: unknown }>, assigned: boolean, missing: boolean, size: number, storageFailure: boolean;
function session(teamAccess: RequestAccess): void {
  vi.mocked(getApiSession).mockResolvedValue({ user: { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' }, error: null, teamAccess });
}
beforeEach(() => {
  vi.clearAllMocks(); calls = []; assigned = true; missing = false; size = 4; storageFailure = false;
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-key-for-upload-confirmations');
  session({ mode: 'legacy' });
  const db = createClient('https://example.supabase.co', 'test-key', { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? 'GET', body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.pathname === '/rest/v1/leads') return Response.json(assigned ? { id: lead } : null);
    if (url.pathname.includes('/object/upload/sign/')) return Response.json({ url: '/object/upload/sign/account-documents/test?token=synthetic' });
    if (url.pathname.includes('/object/list/')) return Response.json([{ name: 'Declaration.pdf', metadata: { size, mimetype: 'application/pdf' } }]);
    if (url.pathname.includes('/storage/')) return storageFailure
      ? Response.json({ message: 'Unavailable' }, { status: 500 }) : method === 'DELETE' ? Response.json([]) : new Response('test');
    if (method === 'POST' || method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json(missing ? null : url.searchParams.has('storage_path') || url.searchParams.has('id') ? row : [row]);
  } } });
  vi.mocked(getSupabaseServerClient).mockReturnValue(db);
});
const context = { params: Promise.resolve({ id: lead }) };
function request(method = 'GET', body?: unknown, query = ''): NextRequest {
  return new NextRequest(`http://localhost/api/leads/${lead}/documents${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
}
const upload = { file_name: row.file_name, content_type: row.content_type, file_size: row.file_size };
function complete(overrides: Record<string, unknown> = {}) {
  return { ...upload, action: 'complete', storage_path: path,
    confirmation: issueUploadConfirmation('synthetic-key-for-upload-confirmations', { actor, path, fileName: row.file_name, contentType: row.content_type, size: 4 }), ...overrides };
}
it('denies missing document access before reading storage or lead records', async () => {
  session({ mode: 'restricted', grants: { 'leads.view': 'agency' } });
  expect((await GET(request(), context)).status).toBe(403);
  expect(calls).toEqual([]);
});
it('checks assigned lead ownership for both listing and upload', async () => {
  session({ mode: 'restricted', grants: { 'leads.view': 'assigned', 'documents.view': 'agency', 'documents.edit': 'assigned' } });
  assigned = false;
  expect((await POST(request('POST', { ...upload, action: 'start' }), context)).status).toBe(404);
  expect(calls).toHaveLength(1);
  expect(calls[0].url.searchParams.get('or')).toContain(actor);
});
it('issues private upload URLs with actor-bound confirmation only after access checks', async () => {
  const response = await POST(request('POST', { ...upload, action: 'start' }), context);
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ upload: { storage_path: expect.stringContaining(`leads/${lead}/`), confirmation: expect.any(String) } });
  expect(calls[0].url.pathname).toBe('/rest/v1/leads');
});
it('rejects forged, cross-lead, expired and wrong-size confirmations before recording a file', async () => {
  expect((await POST(request('POST', complete({ storage_path: path.replace(lead, actor) })), context)).status).toBe(403);
  expect((await POST(request('POST', complete({ file_size: 5 })), context)).status).toBe(403);
  expect((await POST(request('POST', complete({ confirmation: issueUploadConfirmation('synthetic-key-for-upload-confirmations',
    { actor, path, fileName: row.file_name, contentType: row.content_type, size: 4 }, Date.now() - 3 * 3600000) })), context)).status).toBe(403);
  size = 5;
  expect((await POST(request('POST', complete()), context)).status).toBe(409);
  expect(calls.some((call) => call.url.pathname === '/rest/v1/lead_documents' && call.method === 'POST')).toBe(false);
});
it('confirms bytes and uses one unique storage reference for retries', async () => {
  for (let i = 0; i < 2; i++) {
    const response = await POST(request('POST', complete()), context);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: file, download_url: `/api/leads/${lead}/documents?file_id=${file}` });
  }
  const writes = calls.filter((call) => call.url.pathname === '/rest/v1/lead_documents' && call.method === 'POST');
  expect(writes).toHaveLength(2);
  expect(writes[0].url.searchParams.get('on_conflict')).toBe('storage_path');
  expect(writes[0].body).toMatchObject({ storage_path: path, uploaded_by: actor });
});
it('streams authorized downloads and never removes metadata when storage removal fails', async () => {
  const response = await GET(request('GET', undefined, `?file_id=${file}`), context);
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe('application/octet-stream');
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect(await response.text()).toBe('test');
  storageFailure = true;
  expect((await DELETE(request('DELETE', undefined, `?file_id=${file}`), context)).status).toBe(502);
  expect(calls.some((call) => call.url.pathname === '/rest/v1/lead_documents' && call.method === 'DELETE')).toBe(false);
});
