import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type User } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/communication-log/route';
import { getApiSession } from './api-auth';
import { getSupabaseServerClient } from './supabase-server';
import { resolveOutboundEmailRecipient } from './message-delivery';
import { sendAgentEmail } from './agent-email';
import { sendOutboundEmail } from './email-adapter';
import { getAgentEmailSender } from './agent-email-sender';
import { DEFAULT_OUTREACH_SENDER } from '@crm/shared';
import { DEFAULT_EMAIL_DESIGN, documentFromText } from '@crm/shared';
import { templateSnapshot } from './sales-templates';

vi.mock('./api-auth', () => ({ getApiSession: vi.fn(), apiActorName: () => 'Agent' }));
vi.mock('./supabase-server', () => ({ getSupabaseServerClient: vi.fn() }));
vi.mock('./message-delivery', async (original) => ({
  ...await original<typeof import('./message-delivery')>(), resolveOutboundEmailRecipient: vi.fn(),
}));
vi.mock('./agent-email', () => ({ sendAgentEmail: vi.fn() }));
vi.mock('./agent-email-sender', () => ({ getAgentEmailSender: vi.fn() }));
vi.mock('./email-adapter', () => ({ sendOutboundEmail: vi.fn() }));
vi.mock('./agency-membership', () => ({ agencyEnabled: () => false }));
vi.mock('./outreach-engine', () => ({ handleInboundReply: vi.fn() }));
vi.mock('./sales-templates', () => ({ templateSnapshot: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./email-formatting', () => ({ messageDocument: () => undefined, signatureFormatting: vi.fn().mockResolvedValue({}) }));

const actor = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
const account = '168413e9-a6a4-4dff-a8bf-8f8df83dace7';
const file = '168413e9-a6a4-4dff-a8bf-8f8df83dace8';
const user: User = { id: actor, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' };
const requests: Array<{ path: string; body: unknown }> = [];
const urls: URL[] = [];
let allowed: boolean;
let checkFailed: boolean;
let fileVisible: boolean;
let documentChecks: boolean[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(templateSnapshot).mockResolvedValue(null);
  requests.length = 0;
  urls.length = 0;
  allowed = true;
  checkFailed = false;
  fileVisible = true;
  documentChecks = [true, true];
  vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
    'messages.view': 'agency', 'messages.send': 'agency', 'leads.view': 'agency', 'accounts.view': 'agency',
  } } });
  vi.mocked(resolveOutboundEmailRecipient).mockResolvedValue({
    ok: true, recipient: { to: 'recipient@example.test', leadId: null, clientId: account },
  });
  vi.mocked(sendAgentEmail).mockResolvedValue({ id: account, provider: 'gmail', status: 'accepted_by_provider' });
  vi.mocked(sendOutboundEmail).mockResolvedValue('resend');
  vi.mocked(getAgentEmailSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, signatureDocument: undefined, signatureRows: undefined });
  vi.mocked(getSupabaseServerClient).mockReturnValue(createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      urls.push(url);
      const path = url.pathname;
      requests.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path.endsWith('/team_record_dispatch_allowed')) return checkFailed
        ? Response.json({ code: 'XX000', message: 'Authorization unavailable' }, { status: 500 })
        : Response.json(allowed);
      if (path.endsWith('/team_account_document_allowed')) return Response.json(documentChecks.shift() ?? true);
      if (path.endsWith('/client_files')) return Response.json(fileVisible
        ? [{ id: file, client_id: account, file_name: 'Quote', file_url: 'https://example.test/quote', metadata: {} }]
        : []);
      if (path.endsWith('/communication_log')) return Response.json({ id: account });
      return Response.json({ message: 'Unexpected request' }, { status: 500 });
    } },
  }));
});

describe('manual conversation send authorization', () => {
  it('uses the saved sender layout for Resend and skips it when the template has a signature copy', async () => {
    const body = { id: 'body', type: 'body' as const, color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' as const };
    const signatureRows = [{ id: 'signature', background: '#ffffff', columns: [[body]] }];
    vi.mocked(getAgentEmailSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, signature: 'Agent',
      signatureDocument: undefined, signatureRows });
    const send = () => POST(new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account, email_provider: 'resend', request_id: actor }),
    }));
    expect((await send()).status).toBe(201);
    expect(vi.mocked(sendOutboundEmail).mock.calls[0]?.[0]).toMatchObject({ signatureRows });
    expect(vi.mocked(sendOutboundEmail).mock.calls[0]?.[0].body).toBe('Hello\n\n-- \nAgent');
    expect(requests.find((entry) => entry.path.endsWith('/communication_log'))?.body).toMatchObject([{
      metadata: { email_formatting: { signatureRows } },
    }]);
    const design = { ...DEFAULT_EMAIL_DESIGN, rows: [
      { id: 'main', background: '#ffffff', columns: [[body]] },
      { id: 'copy', background: '#ffffff', signature: true as const, columns: [[{ ...body, id: 'text', type: 'text' as const, document: documentFromText('Copied') }]] },
    ] };
    vi.mocked(templateSnapshot).mockResolvedValue({ id: 'template', revision: 1, email_design: design });
    expect((await send()).status).toBe(201);
    expect(vi.mocked(sendOutboundEmail).mock.calls[1]?.[0]).toMatchObject({ body: 'Hello', emailDesign: design });
    expect(vi.mocked(sendOutboundEmail).mock.calls[1]?.[0].signatureRows).toBeUndefined();
  });
  it.each(['gmail', 'resend'] as const)('rechecks current record access before %s delivery', async (provider) => {
    const request = () => new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account,
        email_provider: provider, request_id: actor }),
    });

    allowed = false;
    expect((await POST(request())).status).toBe(403);
    expect(sendAgentEmail).not.toHaveBeenCalled();
    expect(sendOutboundEmail).not.toHaveBeenCalled();
    expect(requests[0]).toEqual({ path: '/rest/v1/rpc/team_record_dispatch_allowed',
      body: { p_actor: actor, p_lead: null, p_client: account } });

    allowed = true;
    expect((await POST(request())).status).toBe(201);
    if (provider === 'gmail') expect(sendAgentEmail).toHaveBeenCalledOnce();
    else expect(sendOutboundEmail).toHaveBeenCalledOnce();
  });

  it('allows assigned-only members to send only after the record authorization check', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
      'messages.view': 'assigned', 'messages.send': 'assigned', 'leads.view': 'assigned', 'accounts.view': 'assigned',
    } } });
    const request = () => new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account,
        email_provider: 'resend', request_id: actor }),
    });

    allowed = false;
    expect((await POST(request())).status).toBe(403);
    expect(sendOutboundEmail).not.toHaveBeenCalled();

    allowed = true;
    expect((await POST(request())).status).toBe(201);
    expect(sendOutboundEmail).toHaveBeenCalledOnce();
    expect(requests.filter((item) => item.path.endsWith('/team_record_dispatch_allowed'))).toHaveLength(3);
  });

  it('checks assigned record access before recording an inbound message', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
      'messages.view': 'assigned', 'messages.send': 'assigned', 'leads.view': 'assigned', 'accounts.view': 'assigned',
    } } });
    const request = () => new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', direction: 'inbound', body: 'Reply',
        lead_id: account }),
    });

    allowed = false;
    expect((await POST(request())).status).toBe(403);
    expect(requests.some((item) => item.path.endsWith('/communication_log'))).toBe(false);

    allowed = true;
    expect((await POST(request())).status).toBe(201);
    expect(requests.some((item) => item.path.endsWith('/communication_log'))).toBe(true);
  });

  it('does not contact either provider if the authorization check fails', async () => {
    checkFailed = true;
    const response = await POST(new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account, email_provider: 'resend' }),
    }));
    expect(response.status).toBe(500);
    expect(sendAgentEmail).not.toHaveBeenCalled();
    expect(sendOutboundEmail).not.toHaveBeenCalled();
  });

  it('passes a fresh permission check to Gmail for its final handoff', async () => {
    vi.mocked(sendAgentEmail).mockImplementationOnce(async (_db, _actor, _input, _options, beforeDispatch) => {
      allowed = false;
      await beforeDispatch?.();
      return { id: account, provider: 'gmail', status: 'accepted_by_provider' };
    });
    const response = await POST(new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account,
        email_provider: 'gmail', request_id: actor }),
    }));
    expect(response.status).toBe(403);
    expect(requests.filter((item) => item.path.endsWith('/team_record_dispatch_allowed'))).toHaveLength(2);
  });

  it.each(['gmail', 'resend'] as const)('blocks %s delivery if contact restrictions change during preparation', async (provider) => {
    const recipient = { ok: true as const, recipient: { to: 'recipient@example.test', leadId: null, clientId: account } };
    vi.mocked(resolveOutboundEmailRecipient).mockResolvedValueOnce(recipient).mockResolvedValueOnce(recipient)
      .mockResolvedValueOnce({ ok: false, status: 403, code: 'opted_out', message: 'Recipient opted out.' });
    if (provider === 'gmail') {
      vi.mocked(sendAgentEmail).mockImplementationOnce(async (_db, _actor, _input, _options, beforeDispatch) => {
        await beforeDispatch?.();
        return { id: account, provider: 'gmail', status: 'accepted_by_provider' };
      });
    }
    const response = await POST(new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account,
        email_provider: provider, request_id: actor }),
    }));
    expect(response.status).toBe(403);
    expect(sendOutboundEmail).not.toHaveBeenCalled();
  });

  it('requires document permission and filters assigned document attachments by account assignment', async () => {
    const request = () => new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account,
        email_provider: 'resend', profile_file_ids: [file] }),
    });
    expect((await POST(request())).status).toBe(403);
    expect(urls.some((url) => url.pathname.endsWith('/client_files'))).toBe(false);

    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
      'messages.view': 'agency', 'messages.send': 'agency', 'leads.view': 'agency', 'accounts.view': 'agency',
      'documents.view': 'assigned',
    } } });
    fileVisible = false;
    expect((await POST(request())).status).toBe(400);
    const query = urls.find((url) => url.pathname.endsWith('/client_files'));
    expect(query?.searchParams.get('account.or')).toBe(`(agent_user_id.eq.${actor},csr_user_id.eq.${actor})`);
    expect(sendOutboundEmail).not.toHaveBeenCalled();

    fileVisible = true;
    expect((await POST(request())).status).toBe(201);
    expect(sendOutboundEmail).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('https://example.test/quote') }));
  });

  it('does not send an attachment when document access is revoked after loading it', async () => {
    vi.mocked(getApiSession).mockResolvedValue({ user, error: null, teamAccess: { mode: 'restricted', grants: {
      'messages.view': 'agency', 'messages.send': 'agency', 'leads.view': 'agency', 'accounts.view': 'agency',
      'documents.view': 'agency',
    } } });
    documentChecks = [true, false];
    const response = await POST(new NextRequest('https://crm.example.test/api/communication-log', {
      method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account,
        email_provider: 'resend', profile_file_ids: [file] }),
    }));
    expect(response.status).toBe(403);
    expect(sendOutboundEmail).not.toHaveBeenCalled();
    expect(requests.filter((item) => item.path.endsWith('/team_account_document_allowed'))).toHaveLength(2);
  });

  it('rejects invalid document selections instead of silently sending without them', async () => {
    for (const selection of [{ profile_file_ids: ['invalid'] }, { profile_files: [null] }]) {
      const response = await POST(new NextRequest('https://crm.example.test/api/communication-log', {
        method: 'POST', body: JSON.stringify({ channel: 'email', body: 'Hello', client_id: account,
          email_provider: 'resend', ...selection }),
      }));
      expect(response.status).toBe(400);
    }
    expect(sendOutboundEmail).not.toHaveBeenCalled();
  });
});
