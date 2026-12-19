import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { getOwnGmailConnection, gmailRequest } from './gmail-provider';
import { GET, POST } from '../app/api/gmail/private/route';
import { sanitizeGmailHtml } from './gmail-html';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn() }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./gmail-provider', () => ({ getOwnGmailConnection: vi.fn(), gmailRequest: vi.fn() }));
const user = '10000000-0000-4000-8000-000000000001';
const record = '10000000-0000-4000-8000-000000000002';
const encoded = Buffer.from('Hello').toString('base64url');
const message = { id: 'm1', threadId: 't1', internalDate: '1780000000000', payload: {
  mimeType: 'text/plain', body: { data: encoded, size: 5 },
  headers: [{ name: 'From', value: 'Client <client@example.invalid>' }, { name: 'To', value: 'agent@example.invalid' }, { name: 'Subject', value: 'Hello' }],
} };
let rpcCalls: Array<{ name: string; body: Record<string, unknown> }>;
const req = (search = '') => new NextRequest(`https://crm.example.invalid/api/gmail/private${search}`);
const post = (body: object) => new NextRequest('https://crm.example.invalid/api/gmail/private', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks(); rpcCalls = [];
  vi.mocked(getApiSession).mockResolvedValue({ user: { id: user, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' }, error: null });
  vi.mocked(getOwnGmailConnection).mockResolvedValue({ id: 'connection1', user_id: user, email: 'agent@example.invalid', status: 'connected',
    sync_enabled: false, private_read_enabled: true, history_id: null, last_sync_at: null, last_error: null, watch_expires_at: null, bootstrap_complete: false });
  vi.mocked(gmailRequest).mockImplementation(async (_db, _id, path) => path.startsWith('/threads?') ? { threads: [{ id: 't1' }] } : { messages: [message] });
  const db = createClient('https://db.example.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (url, init) => {
      const name = new URL(String(url)).pathname.split('/').pop() ?? '';
      rpcCalls.push({ name, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return Response.json(name === 'private_gmail_matches' ? [{ email: 'client@example.invalid' }] : name === 'link_private_gmail_thread' ? 1 : []);
    } },
  });
  vi.mocked(getSupabaseServerClient).mockReturnValue(db);
});
afterEach(() => vi.restoreAllMocks());

it('lists only the signed-in user’s inbox and classifies authorized contacts without importing content', async () => {
  const response = await GET(req());
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toMatchObject({ sharedSync: false, threads: [{ id: 't1', isContact: true }] });
  expect(getOwnGmailConnection).toHaveBeenCalledWith(expect.anything(), user);
  expect(rpcCalls).toEqual([{ name: 'private_gmail_matches', body: { p_actor: user, p_emails: ['client@example.invalid'] } }]);
  expect(vi.mocked(gmailRequest).mock.calls.every((call) => call[1] === 'connection1')).toBe(true);
});
it('does not read a send-only mailbox or an unauthenticated mailbox', async () => {
  vi.mocked(getOwnGmailConnection).mockResolvedValueOnce(null);
  expect((await GET(req())).status).toBe(409);
  expect(gmailRequest).not.toHaveBeenCalled();
  vi.mocked(getApiSession).mockResolvedValueOnce({ user: null, error: NextResponse.json({ message: 'Unauthorized' }, { status: 401 }) });
  expect((await GET(req())).status).toBe(401);
});
it('returns sanitized formatted mail only for the private reader without changing linked content', async () => {
  const html = '<p style="color:red;background-image:url(https://tracker.invalid/pixel)">Hello <b>there</b></p><script>bad()</script><img src="https://tracker.invalid/pixel" onerror="bad()"><a href="javascript:bad()">bad</a>';
  vi.mocked(gmailRequest).mockResolvedValueOnce({ messages: [{ ...message, payload: { ...message.payload, parts: [
    { mimeType: 'text/html', body: { data: Buffer.from(html).toString('base64url') } },
  ] } }] });
  const response = await GET(req('?thread=t1'));
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.messages[0].html).toContain('<b>there</b>');
  expect(result.messages[0].html).toContain('https://tracker.invalid/pixel');
  expect(result.messages[0].html).not.toMatch(/script|onerror|background-image|javascript/i);
  expect(result.messages[0].text).toBe('Hello');
  expect(rpcCalls).toHaveLength(0);
});
it('loads separately stored inline Gmail images for formatted reading', async () => {
  vi.mocked(gmailRequest).mockImplementation(async (_db, _id, path) => {
    if (path.includes('/attachments/image-1')) return { data: Buffer.from('inline-image').toString('base64url'), size: 12 };
    return { messages: [{ ...message, payload: { ...message.payload, parts: [
      { mimeType: 'text/html', body: { data: Buffer.from('<img src="cid:image@example.invalid" alt="Inline">').toString('base64url') } },
      { mimeType: 'image/png', filename: 'image.png',
        headers: [{ name: 'Content-ID', value: '<image@example.invalid>' }], body: { attachmentId: 'image-1', size: 12 } },
    ] } }] };
  });
  const result = await (await GET(req('?thread=t1'))).json();
  expect(result.messages[0].html).toContain('data:image/png;base64,');
  expect(result.messages[0].html).toContain('alt="Inline"');
  expect(result.messages[0].attachments).toEqual([]);
  expect(vi.mocked(gmailRequest).mock.calls.some((call) => call[2] === '/messages/m1/attachments/image-1')).toBe(true);
});
it('returns thread snippets and unread state from Gmail metadata', async () => {
  vi.mocked(gmailRequest).mockImplementation(async (_db, _id, path) => path.startsWith('/threads?')
    ? { threads: [{ id: 't1', snippet: 'A quick update' }] } : { messages: [{ ...message, labelIds: ['INBOX', 'UNREAD'] }] });
  const response = await GET(req());
  expect(await response.json()).toMatchObject({ threads: [{ id: 't1', snippet: 'A quick update', unread: true }] });
});
it('allows safe inline images and links but removes active and relative content', () => {
  const html = sanitizeGmailHtml('<img src="data:image/png;base64,AAAA"><img src="data:image/svg+xml;base64,AAAA"><img src="//tracker.invalid/x"><a href="/api/logout">relative</a><a href="https://example.invalid">safe</a><iframe src="https://example.invalid"></iframe>');
  expect(html).toContain('data:image/png;base64,AAAA');
  expect(html).not.toMatch(/svg|tracker|logout|iframe/);
  expect(html).toContain('href="https://example.invalid"');
  expect(html).toContain('rel="noopener noreferrer"');
});
it('requires explicit sharing and links only provider-fetched messages for the signed-in actor', async () => {
  const data = { thread: 't1', type: 'lead', record };
  expect((await POST(post(data))).status).toBe(400);
  expect(gmailRequest).not.toHaveBeenCalled();
  const response = await POST(post({ ...data, confirmShare: true }));
  expect(response.status).toBe(200);
  expect(rpcCalls).toHaveLength(1);
  expect(rpcCalls[0]).toMatchObject({ name: 'link_private_gmail_thread', body: {
    p_actor: user, p_connection: 'connection1', p_thread: 't1', p_type: 'lead', p_record: record,
    p_messages: [{ id: 'm1', body: 'Hello', direction: 'inbound' }],
  } });
});
it('rejects inconsistent provider threads before sharing', async () => {
  vi.mocked(gmailRequest).mockResolvedValueOnce({ messages: [{ ...message, threadId: 'other' }] });
  expect((await POST(post({ thread: 't1', type: 'lead', record, confirmShare: true }))).status).toBe(503);
  expect(rpcCalls).toHaveLength(0);
});
