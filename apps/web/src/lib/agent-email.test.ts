import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { agentMime, sendAgentEmail } from './agent-email';
import { getAgentSignatureTemplate } from './agent-email-sender';
import { gmailRequest, getOwnGmailConnection } from './gmail-provider';
import { agencyEnabled, agentSender } from './agency-membership';
import { getOutreachSender } from './marketing-profile';
import { DEFAULT_EMAIL_DESIGN, DEFAULT_OUTREACH_SENDER, documentFromText, type EmailRow } from '@crm/shared';
import { WorkspaceError } from './record-scope';

vi.mock('./gmail-provider', () => ({ getOwnGmailConnection: vi.fn(), gmailRequest: vi.fn() }));
vi.mock('./agency-membership', () => ({ agencyEnabled: vi.fn(() => true), agentSender: vi.fn() }));
vi.mock('./marketing-profile', async (original) => ({ ...await original<typeof import('./marketing-profile')>(), getOutreachSender: vi.fn() }));
const user = '10000000-0000-4000-8000-000000000001';
const options = { attemptId: '10000000-0000-4000-8000-000000000002', clientId: '10000000-0000-4000-8000-000000000003', leadId: null };
const input = { to: 'client@example.invalid', subject: 'Review', body: 'Your requested review.' };
interface Call { name: string; method: string; body: Record<string, unknown> | null; url: URL }
let calls: Call[];
let respond: (call: Call) => Response;
let signature: string;
let sharedSignature: { body: string; rows: EmailRow[]; revision: number } | null;
let signaturePreferences: { use_personal: boolean; display_name: string; job_title: string } | null;
let db: SupabaseClient;
beforeEach(() => {
  vi.clearAllMocks(); calls = []; signature = 'Taylor\nShield Assurance'; sharedSignature = null; signaturePreferences = null;
  vi.mocked(agencyEnabled).mockReturnValue(true);
  vi.mocked(getOwnGmailConnection).mockResolvedValue({ id: 'mailbox1', user_id: user, email: 'taylor@example.invalid', status: 'connected', sync_enabled: false, last_sync_at: null, last_error: null, watch_expires_at: null, bootstrap_complete: true, history_id: '90071992547409999' });
  vi.mocked(agentSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, name: 'Taylor', signature: 'Taylor\nShield Assurance' });
  vi.mocked(gmailRequest).mockResolvedValue({ id: 'gmail1', threadId: 'thread1' });
  respond = (call) => Response.json(call.name === 'finalize_agent_email' ? 'communication1' : call.method === 'GET' ? (call.url.searchParams.has('to_email') ? [] : null) : null);
  db = createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (url, init) => {
      const parsed = new URL(String(url));
      const call: Call = { name: parsed.pathname.split('/').pop() ?? '', method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : null, url: parsed };
      calls.push(call);
      if (parsed.pathname.includes('/auth/v1/admin/users/')) return Response.json({ id: user, aud: 'authenticated', created_at: '2026-01-01', email: 'taylor@example.invalid', app_metadata: {}, user_metadata: { signature, full_name: 'Taylor', contact_phone: '555-0101' } });
      if (call.name === 'agency_email_signature') return Response.json(sharedSignature);
      if (call.name === 'email_signature_preferences') return Response.json(signaturePreferences);
      return respond(call);
    } },
  });
});
afterEach(() => vi.unstubAllEnvs());
it('claims before sending, signs as the authenticated agent, and records provider acceptance exactly once', async () => {
  expect(await sendAgentEmail(db, user, input, options)).toMatchObject({ id: 'communication1', provider: 'gmail', status: 'accepted_by_provider' });
  expect(calls.find((call) => call.method === 'POST' && call.name === 'agent_email_attempts')?.body).toMatchObject({ user_id: user, body: 'Your requested review.\n\n-- \nTaylor\nShield Assurance' });
  expect(gmailRequest).toHaveBeenCalledTimes(1);
  expect(calls.at(-1)?.name).toBe('finalize_agent_email');
  const last = vi.mocked(gmailRequest).mock.calls[0];
  const body: { raw: string } = JSON.parse(String(last?.[3]?.body));
  expect(Buffer.from(body.raw, 'base64url').toString()).toContain('<taylor@example.invalid>');
});
it('uses the saved personal signature when sending through personal Gmail', async () => {
  vi.mocked(agencyEnabled).mockReturnValue(false);
  vi.mocked(getOutreachSender).mockResolvedValue(DEFAULT_OUTREACH_SENDER);
  signature = 'My updated signature';
  await sendAgentEmail(db, user, input, options);
  expect(calls.find((call) => call.name === 'agent_email_attempts' && call.method === 'POST')?.body?.body)
    .toContain('-- \nMy updated signature');
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  const plain = /Content-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(mime)?.[1];
  expect(Buffer.from(plain ?? '', 'base64').toString()).toContain('My updated signature');
});
it('sends the agent signature when saved, otherwise the shared design with the agent details', async () => {
  const body: EmailRow['columns'][number][number] = { id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 12, border: 0, radius: 0, align: 'left' };
  sharedSignature = { body: '{{agent_name}}\n{{agent_role}}\n{{agency_name}}', revision: 1,
    rows: [{ id: 'signature', background: '#ffffff', columns: [[body, { ...body, id: 'logo', type: 'image', url: 'https://example.test/logo.png' }]] }] };
  signaturePreferences = { use_personal: false, display_name: 'Morgan Agent', job_title: 'Advisor' };
  signature = '';
  await sendAgentEmail(db, user, input, options);
  const attempt = calls.find((call) => call.name === 'agent_email_attempts' && call.method === 'POST');
  expect(attempt?.body?.body).toContain('Taylor\n');
  expect(attempt?.body?.body).not.toContain('Morgan Agent');
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  const html = mime.split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  expect(Buffer.from(html, 'base64').toString()).toContain('https://example.test/logo.png');

  signature = 'Old personal signature';
  await sendAgentEmail(db, user, input, { ...options, attemptId: '10000000-0000-4000-8000-000000000005' });
  expect(calls.filter((call) => call.name === 'agent_email_attempts' && call.method === 'POST').at(-1)?.body?.body)
    .toContain('Old personal signature');
});
it('does not append the sender signature when the template contains an inserted copy', async () => {
  const body: EmailRow['columns'][number][number] = { id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 12, border: 0, radius: 0, align: 'left' };
  const rows: EmailRow[] = [
    { id: 'main', background: '#ffffff', columns: [[body]] },
    { id: 'signature', background: '#ffffff', signature: true,
      columns: [[{ ...body, id: 'copy', type: 'text', document: documentFromText('Edited signature') }]] },
  ];
  await sendAgentEmail(db, user, input, { ...options, salesTemplate: { id: 'template', revision: 1,
    email_design: { ...DEFAULT_EMAIL_DESIGN, rows } } });
  const attempt = calls.find((call) => call.name === 'agent_email_attempts' && call.method === 'POST');
  expect(attempt?.body?.body).not.toContain('Taylor\nShield Assurance');
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const html = Buffer.from(sent.raw, 'base64url').toString().split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  expect(Buffer.from(html, 'base64').toString()).toContain('Edited signature');
});
it('uses the agent email banner for messages and templates without requiring per-template setup', async () => {
  const original = respond;
  respond = (call) => call.name === 'email_brand_designs'
    ? Response.json({ design: { ...DEFAULT_EMAIL_DESIGN, brand_name: 'Taylor Insurance',
      image_url: 'https://example.invalid/banner.jpg', image_alt: 'Taylor Insurance banner',
      image_link_url: 'https://example.invalid' } })
    : original(call);
  await sendAgentEmail(db, user, input, { ...options, salesTemplate: { id: 'template', revision: 1,
    email_design: { ...DEFAULT_EMAIL_DESIGN, brand_name: 'Old template', image_url: 'https://example.invalid/old.jpg',
      image_alt: 'Old banner', image_link_url: 'https://example.invalid/old' } } });
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  const html = mime.split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  const rendered = Buffer.from(html, 'base64').toString();
  expect(rendered).toContain('https://example.invalid/banner.jpg');
  expect(rendered).toContain('href="https://example.invalid"');
  expect(rendered).not.toContain('https://example.invalid/old.jpg');
  expect(rendered).not.toContain('https://example.invalid/old"');
});
it('resolves inserted signature tags using the actual agent without changing the saved design', async () => {
  const body: EmailRow['columns'][number][number] = { id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 12, border: 0, radius: 0, align: 'left' };
  const rows: EmailRow[] = [
    { id: 'main', background: '#ffffff', columns: [[body]] },
    { id: 'signature', background: '#ffffff', signature: true,
      columns: [[{ ...body, id: 'copy', type: 'text', document: documentFromText('{{agent_name}} {{agent_email}}') }]] },
  ];
  await sendAgentEmail(db, user, input, { ...options, salesTemplate: { id: 'template', revision: 1,
    email_design: { ...DEFAULT_EMAIL_DESIGN, rows } } });
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const html = Buffer.from(sent.raw, 'base64url').toString().split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  expect(Buffer.from(html, 'base64').toString()).toContain('Taylor <a href="mailto:taylor@example.invalid"');
  expect(JSON.stringify(rows)).toContain('{{agent_name}}');
});
it('uses approved signature fields when sending an approved Gmail snapshot', async () => {
  const body: EmailRow['columns'][number][number] = { id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' };
  const rows: EmailRow[] = [
    { id: 'main', background: '#ffffff', columns: [[body]] },
    { id: 'signature', background: '#ffffff', signature: true,
      columns: [[{ ...body, id: 'copy', type: 'text', document: documentFromText('{{agent_name}}') }]] },
  ];
  await sendAgentEmail(db, user, input, { ...options,
    signatureFields: { agent_name: 'Approved Agent', agent_role: '', agency_name: 'Agency', agent_email: '', agent_phone: '' },
    salesTemplate: { id: 'template', revision: 1, email_design: { ...DEFAULT_EMAIL_DESIGN, rows } } });
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const html = Buffer.from(sent.raw, 'base64url').toString().split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  expect(Buffer.from(html, 'base64').toString()).toContain('Approved Agent');
});
it('blocks unresolved signature details before claiming or sending', async () => {
  signature = 'Regards, {{unknown}}';
  await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('layout and signature');
  expect(calls.some((call) => call.name === 'agent_email_attempts' && call.method === 'POST')).toBe(false);
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('resolves personal signature tags in both formatted blocks and the sent message', async () => {
  const body: EmailRow['columns'][number][number] = { id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' };
  signature = 'Regards, {{agent_name}}';
  const signatureRows: EmailRow[] = [{ id: 'row', background: '#ffffff', columns: [[body,
    { ...body, id: 'extra', type: 'text', document: { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: '{{agent_email}}', marks: [{ type: 'bold' }] },
    ] }] } }]] }];
  const original = respond;
  respond = call => call.name === 'email_signature_designs'
    ? Response.json({ document: documentFromText(signature), rows: signatureRows }) : original(call);
  await sendAgentEmail(db, user, input, options);
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  const plain = /Content-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(mime)?.[1];
  const html = /Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(mime)?.[1];
  expect(Buffer.from(plain ?? '', 'base64').toString()).toContain('taylor@example.invalid');
  expect(Buffer.from(html ?? '', 'base64').toString()).toContain('<strong><a href="mailto:taylor@example.invalid"');
  expect(Buffer.from(html ?? '', 'base64').toString()).not.toContain('{{');
  expect(signatureRows[0]!.columns[0]![1]!.document?.content?.[0]?.content?.[0]?.text).toBe('{{agent_email}}');
});
it('sends a designed signature without inserting a second agency website into its body block', async () => {
  const block: EmailRow['columns'][number][number] = { id: 'name', type: 'body', color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' };
  signature = 'Taylor';
  const signatureRows: EmailRow[] = [{ id: 'row', background: '#ffffff', widths: [42, 58], columns: [
    [{ ...block, id: 'image', type: 'image', url: 'https://example.invalid/logo.png' }],
    [block, { ...block, id: 'social', type: 'social', links: [{ network: 'website', href: 'https://www.shield-assurance.com/' }] }],
  ] }];
  const original = respond;
  respond = call => call.name === 'email_signature_designs'
    ? Response.json({ document: documentFromText(signature), rows: signatureRows }) : original(call);
  await sendAgentEmail(db, user, input, options);
  const attempt = calls.find(call => call.name === 'agent_email_attempts' && call.method === 'POST');
  expect(attempt?.body?.body).toBe(`${input.body}\n\n-- \nTaylor`);
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  const html = mime.split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  const rendered = Buffer.from(html, 'base64').toString();
  expect(rendered.match(/href="https:\/\/www\.shield-assurance\.com\/?"/g)).toHaveLength(1);
  expect(rendered).toContain('width:400px;max-width:100%');
  expect(rendered).toContain('width="168"');
});
it('keeps personal signature tags when loading a reusable signature template', async () => {
  signature = 'Regards, {{agent_name}}';
  const document = documentFromText(signature);
  const original = respond;
  respond = call => call.name === 'email_signature_designs' ? Response.json({ document, rows: null }) : original(call);
  expect(await getAgentSignatureTemplate(db, user)).toMatchObject({ signature, signatureDocument: document });
});
it('includes rich body and personal signature styles in Gmail and its durable formatting snapshot', async () => {
  const bodyDocument = documentFromText(input.body);
  const signatureDocument = { type: 'doc' as const, content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Taylor\nShield Assurance', marks: [{ type: 'bold' }] },
  ] }] };
  const original = respond;
  respond = call => call.name === 'email_signature_designs' ? Response.json({ document: signatureDocument }) : original(call);
  await sendAgentEmail(db, user, { ...input, bodyDocument }, options);
  expect(calls.find(call => call.name === 'agent_email_attempts' && call.method === 'POST')?.body?.email_formatting)
    .toMatchObject({ bodyDocument, signatureDocument });
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  const html = /Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(mime)?.[1];
  expect(Buffer.from(html ?? '', 'base64').toString()).toContain('<strong>Taylor\nShield Assurance</strong>');
});
it('sends the approved template design and rejects reuse of the request with different branding', async () => {
  const design = { ...DEFAULT_EMAIL_DESIGN, brand_name: 'Example agency', heading: 'Welcome',
    button_label: 'See details', button_url: 'https://example.invalid/details' };
  const branded = { ...options, salesTemplate: { id: 'welcome', revision: 1, email_design: design } };
  await sendAgentEmail(db, user, input, branded);
  const sent = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body)) as { raw: string };
  const mime = Buffer.from(sent.raw, 'base64url').toString();
  const part = mime.split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!;
  expect(Buffer.from(part, 'base64').toString()).toContain('href="https://example.invalid/details"');
  respond = () => Response.json({ id: options.attemptId, user_id: user, status: 'recorded', content_hash: 'different' });
  await expect(sendAgentEmail(db, user, input, { ...branded, salesTemplate: { ...branded.salesTemplate, email_design: { ...design, heading: 'Changed' } } })).rejects.toThrow('different sender or content');
  expect(gmailRequest).toHaveBeenCalledTimes(1);
});
it('does not contact Gmail without an own connected mailbox or stable request ID', async () => {
  await expect(sendAgentEmail(db, user, input, { ...options, attemptId: 'invalid' })).rejects.toThrow('stable send request');
  vi.mocked(getOwnGmailConnection).mockResolvedValue(null);
  await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('own Gmail');
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('never sends again after ambiguous provider acceptance', async () => {
  vi.mocked(gmailRequest).mockRejectedValue(new Error('timeout'));
  await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('Do not resend');
  expect(calls.some((call) => call.body?.status === 'acceptance_unknown')).toBe(true);
});
it('does not send a new request to a recipient with an unresolved attempt', async () => {
  const original = respond;
  respond = (call) => call.name === 'agent_email_attempts' && call.url.searchParams.has('to_email') ? Response.json([{ id: 'prior' }]) : original(call);
  await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('prior send');
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('prevents content or sender changes from reusing an existing attempt ID', async () => {
  respond = () => Response.json({ id: options.attemptId, user_id: user, status: 'recorded', content_hash: 'different' });
  await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('different sender or content');
  expect(gmailRequest).not.toHaveBeenCalled();
});
it.each(['recorded', 'accepted_by_provider', 'acceptance_unknown'])('preserves pre-presentation-update retry safety for a %s attempt', async (status) => {
  const sender = { ...DEFAULT_OUTREACH_SENDER, name: 'Taylor', signature: 'Taylor\nShield Assurance' };
  const content_hash = createHash('sha256').update(JSON.stringify({
    input: { ...input, body: `${input.body}\n\n-- \n${sender.signature}` }, options, connection: 'mailbox1', sender,
  })).digest('hex');
  const original = respond;
  respond = (call) => call.name === 'agent_email_attempts' && call.method === 'GET' && !call.url.searchParams.has('to_email')
    ? Response.json({ user_id: user, status, content_hash, communication_id: 'communication1' }) : original(call);
  if (status === 'acceptance_unknown') await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('Do not resend');
  else expect(await sendAgentEmail(db, user, input, options)).toMatchObject({ id: 'communication1' });
  expect(gmailRequest).not.toHaveBeenCalled();
});
it.each([false, true])('retains readable plain text, escaped HTML, website links and original attachment data (attachment=%s)', (attachment) => {
  const mime = agentMime({ ...input, body: 'Hello <script>\n\n-- \nTaylor\nhttps://www.shield-assurance.com',
    ...(attachment ? { attachments: [{ filename: 'quote.pdf', type: 'application/pdf', content: Buffer.from('original file').toString('base64') }] } : {}),
  }, 'taylor@example.invalid', 'Taylor', '<qa@example.invalid>');
  expect(mime).toContain('Content-Type: multipart/alternative;');
  expect(mime).toContain('Content-Type: text/plain; charset=UTF-8');
  expect(mime).toContain('Content-Type: text/html; charset=UTF-8');
  const encoded = /Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(mime)![1]!;
  const html = Buffer.from(encoded, 'base64').toString();
  expect(html).toContain('Hello &lt;script&gt;');
  expect(html).toContain('href="https://www.shield-assurance.com"');
  if (attachment) {
    expect(mime).toContain('Content-Type: multipart/mixed;');
    expect(mime).toContain('Content-Disposition: attachment; filename="quote.pdf"');
    expect(mime).toContain(Buffer.from('original file').toString('base64'));
  }
});
it('blocks concurrent duplicate claims without a second provider call', async () => {
  const original = respond;
  respond = (call) => call.name === 'agent_email_attempts' && call.method === 'POST'
    ? Response.json({ code: '23505', message: 'duplicate' }, { status: 409 }) : original(call);
  await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('Another request claimed');
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('releases the claimed attempt if the final authorization check rejects the send', async () => {
  const original = respond;
  respond = (call) => call.name === 'agent_email_attempts' && call.method === 'DELETE'
    ? Response.json({ id: options.attemptId }) : original(call);
  const recheck = vi.fn(async () => { throw new WorkspaceError('Access was revoked.', 403); });
  await expect(sendAgentEmail(db, user, input, options, recheck)).rejects.toMatchObject({ status: 403 });
  const release = calls.find((call) => call.name === 'agent_email_attempts' && call.method === 'DELETE');
  expect(release?.url.searchParams.get('id')).toBe(`eq.${options.attemptId}`);
  expect(release?.url.searchParams.get('user_id')).toBe(`eq.${user}`);
  expect(release?.url.searchParams.get('status')).toBe('eq.sending');
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('reports when a denied attempt cannot be released', async () => {
  const original = respond;
  respond = (call) => call.name === 'agent_email_attempts' && call.method === 'DELETE'
    ? Response.json({ code: 'XX000', message: 'release failed' }, { status: 500 }) : original(call);
  await expect(sendAgentEmail(db, user, input, options, async () => { throw new WorkspaceError('Access was revoked.', 403); }))
    .rejects.toMatchObject({ status: 503, message: expect.stringContaining('No email was sent') });
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('surfaces the shared mailbox limit without a Gmail request', async () => {
  const original = respond;
  respond = (call) => call.name === 'agent_email_attempts' && call.method === 'POST'
    ? Response.json({ code: 'PT429', message: 'mailbox limit' }, { status: 429 }) : original(call);
  await expect(sendAgentEmail(db, user, input, options)).rejects.toMatchObject({ status: 429 });
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('retries bookkeeping for known acceptance without contacting Gmail', async () => {
  let stored: Record<string, unknown> | null = null;
  const original = respond;
  respond = (call) => {
    if (call.name === 'agent_email_attempts' && call.method === 'POST') stored = call.body;
    if (call.name === 'agent_email_attempts' && call.method === 'GET' && stored && !call.url.searchParams.has('to_email')) return Response.json({ ...stored, status: 'accepted_by_provider' });
    return original(call);
  };
  await sendAgentEmail(db, user, input, options);
  vi.mocked(gmailRequest).mockClear();
  expect(await sendAgentEmail(db, user, input, options)).toMatchObject({ id: 'communication1' });
  expect(gmailRequest).not.toHaveBeenCalled();
});
it('does not report success when accepted-message recording fails', async () => {
  const original = respond;
  respond = (call) => call.name === 'finalize_agent_email' ? Response.json({ code: 'XX000', message: 'database unavailable' }, { status: 500 }) : original(call);
  await expect(sendAgentEmail(db, user, input, options)).rejects.toThrow('recording is incomplete');
  expect(gmailRequest).toHaveBeenCalledTimes(1);
});
it.each([true, false])('uses only an own-mailbox thread mapping when replying (ownCopy=%s)', async (ownCopy) => {
  const original = respond;
  respond = (call) => call.name === 'communication_log' ? Response.json({ client_id: options.clientId, direction: 'inbound', subject: 'Review',
    metadata: { from: input.to, to: 'original-agent@example.invalid', rfc_message_id: '<prior@example.invalid>', references: '<original@example.invalid>' } })
    : call.name === 'gmail_message_links' ? Response.json(ownCopy ? { gmail_thread_id: 'own-thread' } : null) : original(call);
  await sendAgentEmail(db, user, { ...input, subject: 'Re: Review' }, { ...options, replyId: '10000000-0000-4000-8000-000000000004' });
  const providerInput: { raw: string; threadId?: string } = JSON.parse(String(vi.mocked(gmailRequest).mock.calls[0]?.[3]?.body));
  expect(providerInput.threadId).toBe(ownCopy ? 'own-thread' : undefined);
  expect(Buffer.from(providerInput.raw, 'base64url').toString().includes('In-Reply-To:')).toBe(ownCopy);
});
it('blocks a reply instead of silently sending to a changed primary email', async () => {
  const original = respond;
  respond = (call) => call.name === 'communication_log' ? Response.json({ client_id: options.clientId, direction: 'inbound', subject: 'Review', metadata: { from: 'different@example.invalid' } }) : original(call);
  await expect(sendAgentEmail(db, user, input, { ...options, replyId: '10000000-0000-4000-8000-000000000004' })).rejects.toThrow('different recipient');
  expect(gmailRequest).not.toHaveBeenCalled();
});
