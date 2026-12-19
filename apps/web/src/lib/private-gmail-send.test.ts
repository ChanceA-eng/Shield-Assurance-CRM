import { beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { DEFAULT_EMAIL_DESIGN, documentFromText } from '@crm/shared';
import { GET as getPrivateGmail } from '../app/api/gmail/private/route';
import { POST as sendPrivateGmail } from '../app/api/gmail/private/send/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { getOwnGmailConnection, gmailRequest } from './gmail-provider';
import { getAgentEmailSender, getAgentSignatureFields } from './agent-email-sender';
import { templateSnapshot } from './sales-templates';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn(), apiActorName: () => 'Agent' }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./gmail-provider', () => ({ getOwnGmailConnection: vi.fn(), gmailRequest: vi.fn() }));
vi.mock('./agent-email-sender', () => ({ getAgentEmailSender: vi.fn(), getAgentSignatureFields: vi.fn() }));
vi.mock('./sales-templates', () => ({ templateSnapshot: vi.fn() }));

const user = '10000000-0000-4000-8000-000000000001';
const requestId = '20000000-0000-4000-8000-000000000001';
const connection = {
  id: 'connection-1', user_id: user, email: 'agent@example.invalid', status: 'connected' as const,
  sync_enabled: false, private_read_enabled: true, history_id: null, last_sync_at: null, last_error: null,
  watch_expires_at: null, bootstrap_complete: false,
};
const thread = {
  messages: [{
    id: 'gmail-1', threadId: 'thread-1', internalDate: '1780000000000',
    payload: { mimeType: 'text/plain', body: { data: Buffer.from('Hello').toString('base64url'), size: 5 }, headers: [
      { name: 'From', value: 'Client <client@example.invalid>' },
      { name: 'To', value: 'agent@example.invalid' },
      { name: 'Subject', value: 'Re: Policy question' },
      { name: 'Message-ID', value: '<latest@example.invalid>' },
      { name: 'References', value: '<first@example.invalid>' },
    ] },
  }],
};
const preview = {
  threadId: 'thread-1', to: 'client@example.invalid', subject: 'Re: Policy question',
  inReplyTo: '<latest@example.invalid>', references: '<first@example.invalid>',
};
let rpcCalls: Array<{ name: string; body: Record<string, unknown> }>;
let claimResult: Record<string, unknown>;
let lookupResult: Record<string, unknown>;

const privateRequest = (body: object) => new NextRequest('https://crm.example.invalid/api/gmail/private/send', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

function decodedMime(raw: string): string {
  return [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/g)]
    .map((match) => Buffer.from(match[1]!.replace(/\s/g, ''), 'base64').toString())
    .join('\n');
}

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls = [];
  claimResult = { status: 'claimed' };
  lookupResult = { status: 'missing' };
  vi.mocked(getApiSession).mockResolvedValue({
    user: { id: user, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' }, error: null,
  });
  vi.mocked(getOwnGmailConnection).mockResolvedValue(connection);
  vi.mocked(getAgentEmailSender).mockResolvedValue({
    name: 'Agent', signature: 'Agent signature', agency: 'Shield Assurance',
  } as Awaited<ReturnType<typeof getAgentEmailSender>>);
  vi.mocked(getAgentSignatureFields).mockResolvedValue({
    agent_name: 'Agent', agent_role: '', agency_name: 'Shield Assurance', agent_email: '', agent_phone: '',
  });
  vi.mocked(templateSnapshot).mockResolvedValue(null);
  vi.mocked(gmailRequest).mockImplementation(async (_db, _connection, path, init) => {
    if (init?.method === 'POST') return { id: 'accepted-1', threadId: 'thread-1' };
    return thread;
  });
  const db = createClient('https://db.example.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, init) => {
      const name = new URL(String(url)).pathname.split('/').pop() ?? '';
      rpcCalls.push({ name, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      if (name === 'lookup_private_gmail_send') return Response.json(lookupResult);
      if (name === 'claim_private_gmail_send') return Response.json(claimResult);
      if (name === 'finish_private_gmail_send' || name === 'mark_private_gmail_send_uncertain') return Response.json(true);
      return Response.json(null);
    } },
  });
  vi.mocked(getSupabaseServerClient).mockReturnValue(db);
});

it('provides a mailbox-derived reply preview with exact RFC metadata', async () => {
  const response = await getPrivateGmail(new NextRequest('https://crm.example.invalid/api/gmail/private?thread=thread-1'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ replyPreview: preview, messages: [{ outbound: false }] });
});

it('keeps a designed signature compact without adding a second website', async () => {
  const block = { id: 'name', type: 'body' as const, color: '#000000', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' as const };
  vi.mocked(getAgentEmailSender).mockResolvedValue({
    name: 'Agent', signature: 'Agent signature', agency: 'Shield Assurance',
    signatureDocument: documentFromText('Agent signature'),
    signatureRows: [{ id: 'row', background: '#ffffff', columns: [[block, {
      ...block, id: 'site', type: 'social' as const, links: [{ network: 'website' as const, href: 'https://www.shield-assurance.com/' }],
    }]] }],
  } as Awaited<ReturnType<typeof getAgentEmailSender>>);
  const response = await sendPrivateGmail(privateRequest({ requestId, mode: 'new', to: 'client@example.invalid', subject: 'Hello', body: 'Hello.', useSignature: true }));
  expect(response.status).toBe(200);
  const sent = vi.mocked(gmailRequest).mock.calls.find((call) => call[3]?.method === 'POST');
  const raw = JSON.parse(String(sent?.[3]?.body)).raw as string;
  const mime = Buffer.from(raw, 'base64url').toString();
  const htmlPart = mime.split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  const html = Buffer.from(htmlPart, 'base64').toString();
  expect(html.match(/href="https:\/\/www\.shield-assurance\.com\/?"/g)).toHaveLength(1);
  expect(html).toContain('width:400px;max-width:100%');
});

it('marks messages from the connected mailbox as outbound', async () => {
  const outgoing = { messages: thread.messages.map((message) => ({
    ...message, payload: { ...message.payload, headers: message.payload.headers.map((header) =>
      header.name === 'From' ? { ...header, value: 'Agent <agent@example.invalid>' } : header) },
  })) };
  vi.mocked(gmailRequest).mockResolvedValueOnce(outgoing);
  const response = await getPrivateGmail(new NextRequest('https://crm.example.invalid/api/gmail/private?thread=thread-1'));
  expect(await response.json()).toMatchObject({ messages: [{ outbound: true }] });
});

it('uses a single valid Reply-To address for inbound messages', async () => {
  const withReplyTo = {
    messages: thread.messages.map((message) => ({
      ...message,
      payload: { ...message.payload, headers: [
        ...message.payload.headers, { name: 'Reply-To', value: 'Reply desk <reply@example.invalid>' },
      ] },
    })),
  };
  vi.mocked(gmailRequest).mockImplementation(async (_db, _connection, _path, init) =>
    init?.method === 'POST' ? { id: 'accepted-1', threadId: 'thread-1' } : withReplyTo);
  const response = await getPrivateGmail(new NextRequest('https://crm.example.invalid/api/gmail/private?thread=thread-1'));
  const result = await response.json();
  expect(result).toMatchObject({ replyPreview: { ...preview, to: 'reply@example.invalid' } });
  const sent = await sendPrivateGmail(privateRequest({ requestId, mode: 'reply', replyPreview: result.replyPreview, body: 'Hello.' }));
  expect(sent.status).toBe(200);
  const send = vi.mocked(gmailRequest).mock.calls.find((call) => call[3]?.method === 'POST');
  const raw = Buffer.from(String(JSON.parse(String(send?.[3]?.body)).raw), 'base64url').toString();
  expect(raw).toContain('To: reply@example.invalid');
});

it('surfaces ambiguous Reply-To and provider metadata errors without offering an unsafe preview', async () => {
  const ambiguous = {
    messages: thread.messages.map((message) => ({
      ...message,
      payload: { ...message.payload, headers: [
        ...message.payload.headers, { name: 'Reply-To', value: 'first@example.invalid, second@example.invalid' },
      ] },
    })),
  };
  vi.mocked(gmailRequest).mockResolvedValueOnce(ambiguous);
  const unavailable = await getPrivateGmail(new NextRequest('https://crm.example.invalid/api/gmail/private?thread=thread-1'));
  expect(unavailable.status).toBe(200);
  expect(await unavailable.json()).toMatchObject({
    replyPreview: null, replyUnavailable: expect.stringContaining('ambiguous Reply-To'),
  });

  vi.mocked(gmailRequest).mockImplementation(async (_db, _connection, _path, init) =>
    init?.method === 'POST' ? { id: 'accepted-1', threadId: 'thread-1' } : ambiguous);
  const attempted = await sendPrivateGmail(privateRequest({ requestId, mode: 'reply', replyPreview: preview, body: 'Hello.' }));
  expect(attempted.status).toBe(422);
  expect(vi.mocked(gmailRequest).mock.calls.filter((call) => call[3]?.method === 'POST')).toHaveLength(0);
  expect(rpcCalls.map((call) => call.name)).toEqual(['lookup_private_gmail_send']);

  vi.mocked(gmailRequest).mockResolvedValueOnce({ messages: 'invalid' });
  const failed = await getPrivateGmail(new NextRequest('https://crm.example.invalid/api/gmail/private?thread=thread-1'));
  expect(failed.status).toBe(503);
  expect(await failed.json()).toMatchObject({ message: 'Gmail returned an invalid thread.' });
});

it('preserves an empty subject in reply previews and sends it as an empty header', async () => {
  const emptySubject = {
    messages: thread.messages.map((message) => ({
      ...message,
      payload: { ...message.payload, headers: message.payload.headers.map((header) =>
        header.name === 'Subject' ? { ...header, value: '' } : header) },
    })),
  };
  vi.mocked(gmailRequest).mockImplementation(async (_db, _connection, _path, init) =>
    init?.method === 'POST' ? { id: 'accepted-1', threadId: 'thread-1' } : emptySubject);
  const previewResponse = await getPrivateGmail(new NextRequest('https://crm.example.invalid/api/gmail/private?thread=thread-1'));
  const replyPreview = (await previewResponse.json()).replyPreview;
  expect(replyPreview).toMatchObject({ ...preview, subject: '' });
  const response = await sendPrivateGmail(privateRequest({ requestId, mode: 'reply', replyPreview, body: 'Thanks.' }));
  expect(response.status).toBe(200);
  const send = vi.mocked(gmailRequest).mock.calls.find((call) => call[3]?.method === 'POST');
  const raw = Buffer.from(String(JSON.parse(String(send?.[3]?.body)).raw), 'base64url').toString();
  expect(raw).toContain('Subject: \r\n');
});

it('sends a private reply to the fetched recipient in the fetched Gmail thread without a CRM record', async () => {
  const response = await sendPrivateGmail(privateRequest({
    requestId, mode: 'reply', replyPreview: preview, body: 'Thanks for your note.', useSignature: true,
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 'sent', requestId, threadId: 'thread-1', gmailMessageId: 'accepted-1' });
  const send = vi.mocked(gmailRequest).mock.calls.find((call) => call[3]?.method === 'POST');
  expect(send?.[2]).toBe('/messages/send');
  expect(JSON.parse(String(send?.[3]?.body))).toMatchObject({ threadId: 'thread-1' });
  const raw = Buffer.from(String(JSON.parse(String(send?.[3]?.body)).raw), 'base64url').toString();
  const content = decodedMime(raw);
  expect(raw).toContain('To: client@example.invalid');
  expect(content).toContain('Agent signature');
  expect(content).not.toContain('https://www.shield-assurance.com');
  expect(raw).toContain('In-Reply-To: <latest@example.invalid>');
  expect(raw).toContain('References: <first@example.invalid> <latest@example.invalid>');
  expect(rpcCalls.map((call) => call.name)).toEqual(['lookup_private_gmail_send', 'claim_private_gmail_send', 'finish_private_gmail_send']);
});

it('leaves the signature off by default for personal Gmail messages', async () => {
  const response = await sendPrivateGmail(privateRequest({
    requestId, mode: 'reply', replyPreview: preview, body: 'Thanks for your note.',
  }));
  expect(response.status).toBe(200);
  const send = vi.mocked(gmailRequest).mock.calls.find((call) => call[3]?.method === 'POST');
  const raw = Buffer.from(String(JSON.parse(String(send?.[3]?.body)).raw), 'base64url').toString();
  expect(decodedMime(raw)).not.toContain('Agent signature');
  expect(getAgentEmailSender).not.toHaveBeenCalled();
});

it('rejects changed reply preview metadata and never dispatches that message', async () => {
  const response = await sendPrivateGmail(privateRequest({
    requestId, mode: 'reply', replyPreview: { ...preview, to: 'attacker@example.invalid' }, body: 'Thanks.',
  }));
  expect(response.status).toBe(409);
  expect(gmailRequest).toHaveBeenCalledTimes(1);
  expect(rpcCalls.map((call) => call.name)).toEqual(['lookup_private_gmail_send']);
});

it('sends a new email without a CRM record and rejects multi-recipient input', async () => {
  const response = await sendPrivateGmail(privateRequest({
    requestId, mode: 'new', to: 'client@example.invalid', subject: 'A private note', body: 'Hello.',
  }));
  expect(response.status).toBe(200);
  expect(gmailRequest).toHaveBeenCalledWith(expect.anything(), connection.id, '/messages/send', expect.objectContaining({ method: 'POST' }));
  vi.clearAllMocks();
  vi.mocked(getApiSession).mockResolvedValue({
    user: { id: user, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' }, error: null,
  });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://db.example.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
  }));
  const invalid = await sendPrivateGmail(privateRequest({
    requestId, mode: 'new', to: 'client@example.invalid,other@example.invalid', subject: 'Private', body: 'Hello.',
  }));
  expect(invalid.status).toBe(400);
});

it('sends a formatted signature containing the plain agency website', async () => {
  const signature = 'Agent\nwww.shield-assurance.com';
  vi.mocked(getAgentEmailSender).mockResolvedValue({
    name: 'Agent', signature, agency: 'Shield Assurance', signatureDocument: documentFromText(signature),
  } as Awaited<ReturnType<typeof getAgentEmailSender>>);
  const response = await sendPrivateGmail(privateRequest({
    requestId, mode: 'new', to: 'client@example.invalid', subject: 'Hello', body: 'Hello.', useSignature: true,
  }));
  expect(response.status).toBe(200);
  const send = vi.mocked(gmailRequest).mock.calls.find((call) => call[3]?.method === 'POST');
  const raw = Buffer.from(String(JSON.parse(String(send?.[3]?.body)).raw), 'base64url').toString();
  expect(decodedMime(raw)).toContain('https://www.shield-assurance.com');
});

it('preserves validated rich formatting and does not allow an unverified template design override', async () => {
  const formatted = await sendPrivateGmail(privateRequest({
    requestId, mode: 'new', to: 'client@example.invalid', subject: 'Formatted', body: 'Formatted body',
    bodyDocument: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Formatted body' }] }] },
    emailDesign: { ...DEFAULT_EMAIL_DESIGN, brand_name: 'Shield Assurance' },
  }));
  expect(formatted.status).toBe(200);
  const send = vi.mocked(gmailRequest).mock.calls.find((call) => call[3]?.method === 'POST');
  const raw = Buffer.from(String(JSON.parse(String(send?.[3]?.body)).raw), 'base64url').toString();
  const content = decodedMime(raw);
  expect(content).toContain('Formatted body');
  expect(content).toContain('Shield Assurance');

  vi.clearAllMocks();
  vi.mocked(getApiSession).mockResolvedValue({
    user: { id: user, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' }, error: null,
  });
  vi.mocked(getOwnGmailConnection).mockResolvedValue(connection);
  vi.mocked(getAgentEmailSender).mockResolvedValue({
    name: 'Agent', signature: 'Agent signature', agency: 'Shield Assurance',
  } as Awaited<ReturnType<typeof getAgentEmailSender>>);
  vi.mocked(templateSnapshot).mockResolvedValue({ id: 'template', revision: 1, email_design: DEFAULT_EMAIL_DESIGN });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://db.example.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
  }));
  const forged = await sendPrivateGmail(privateRequest({
    requestId, mode: 'new', to: 'client@example.invalid', subject: 'Template', body: 'Hello',
    sales_template: { id: 'template', revision: 1 },
    emailDesign: { ...DEFAULT_EMAIL_DESIGN, brand_name: 'Attacker override' },
  }));
  expect(forged.status).toBe(409);
  expect(gmailRequest).not.toHaveBeenCalled();
});

it('replays a confirmed request idempotently and blocks uncertain delivery', async () => {
  lookupResult = { status: 'sent', messageId: 'accepted-1', threadId: 'thread-1' };
  const sent = await sendPrivateGmail(privateRequest({
    requestId, mode: 'reply', replyPreview: preview, body: 'Thanks for your note.', useSignature: true,
  }));
  expect(sent.status).toBe(200);
  expect(gmailRequest).not.toHaveBeenCalled();

  vi.clearAllMocks();
  lookupResult = { status: 'uncertain' };
  vi.mocked(getApiSession).mockResolvedValue({
    user: { id: user, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' }, error: null,
  });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://db.example.invalid', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async () => Response.json({ status: 'uncertain' }) },
  }));
  vi.mocked(getOwnGmailConnection).mockResolvedValue(connection);
  vi.mocked(getAgentEmailSender).mockResolvedValue({ name: 'Agent', signature: 'Agent signature', agency: 'Shield Assurance' } as Awaited<ReturnType<typeof getAgentEmailSender>>);
  const uncertain = await sendPrivateGmail(privateRequest({
    requestId, mode: 'reply', replyPreview: preview, body: 'Thanks for your note.',
  }));
  expect(uncertain.status).toBe(409);
  expect(gmailRequest).not.toHaveBeenCalled();
});
