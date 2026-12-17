import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { DEFAULT_EMAIL_DESIGN, DEFAULT_OUTREACH_SENDER, documentFromText, emailPlainText, renderEmailHtml, type EmailRow, type SalesTemplate } from '@crm/shared';
import { sendResendEmail } from '@crm/shared/resend';
import { getOutreachSender } from './marketing-profile';
import { checkEmailOptOut } from './message-delivery';
import { listSalesTemplates } from './sales-templates';
import { readSharedSignature } from './shared-signature';
import { sendWebsiteWorkflowEmail } from './website-workflow-email';
import { getAgentEmailSender, getAgentSignatureFields } from './agent-email-sender';

vi.mock('@crm/shared/resend', () => ({
  resendConfiguration: () => ({ from: 'agency@example.invalid', replyTo: 'reply@example.invalid' }),
  sendResendEmail: vi.fn(),
}));
vi.mock('./marketing-profile', () => ({ getOutreachSender: vi.fn() }));
vi.mock('./message-delivery', () => ({ checkEmailOptOut: vi.fn() }));
vi.mock('./agent-email-sender', () => ({ getAgentEmailSender: vi.fn(), getAgentSignatureFields: vi.fn() }));
vi.mock('./sales-templates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sales-templates')>();
  return { ...actual, listSalesTemplates: vi.fn() };
});
vi.mock('./shared-signature', async (importOriginal) => ({ ...await importOriginal<typeof import('./shared-signature')>(), readSharedSignature: vi.fn() }));

const id = 'e9c01a31-1e57-4a26-b3d4-65e5a7b1f88a';
const template: SalesTemplate = {
  id: 'follow_up', name: 'Follow up', category: 'First contact', subject: 'Hello {{contact_name}}',
  email_body: 'Hello {{contact_name}}', sms_body: 'Hello', revision: 1, archived: false, builtin: false,
};
const rows: EmailRow[] = [{ id: 'row', background: '#ffffff', columns: [[{
  id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 12, border: 0, radius: 4, align: 'left',
}]] }];
const job = { id, leadId: id, email: 'person@example.invalid', template: 'follow_up:1' };
let leadEmail: string;
let logFails: boolean;
let logged: unknown;
let assignedAgent: string | null;
let leadRuleEligible: boolean;
let scheduledRuleEligible: boolean;
const db = () => createClient('https://db.example.invalid', 'test-key', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/leads')) return Response.json({ id, full_name: 'Test Lead', email: leadEmail, business: null, account_id: null, archived_at: null, agent_user_id: assignedAgent });
    if (path.endsWith('/clients')) return Response.json({ id, full_name: 'Test Client', email: leadEmail, agent_user_id: assignedAgent });
    if (path.endsWith('/agency_information')) return Response.json(null);
    if (path.endsWith('/check_lead_email_workflow')) return Response.json(leadRuleEligible);
    if (path.endsWith('/check_scheduled_email_workflow')) return Response.json(scheduledRuleEligible);
    if (path.endsWith('/communication_log')) {
      logged = JSON.parse(String(init?.body));
      return logFails ? Response.json({ message: 'Save unavailable' }, { status: 500 }) : Response.json({ id });
    }
    return Response.json({ message: 'Unexpected request' }, { status: 500 });
  } },
});
beforeEach(() => {
  vi.clearAllMocks(); leadEmail = job.email; logFails = false; logged = null; assignedAgent = null; leadRuleEligible = true; scheduledRuleEligible = true;
  vi.stubEnv('CRM_WEB_ORIGIN', 'https://crm.example.invalid');
  vi.stubEnv('EMAIL_POSTAL_ADDRESS', '123 Example Street');
  vi.stubEnv('EMAIL_UNSUBSCRIBE_SECRET', 'a'.repeat(32));
  vi.mocked(listSalesTemplates).mockResolvedValue([template]);
  vi.mocked(getOutreachSender).mockResolvedValue(DEFAULT_OUTREACH_SENDER);
  vi.mocked(readSharedSignature).mockResolvedValue({ body: '{{agent_name}}\n{{agency_name}}', rows, revision: 1 });
  vi.mocked(checkEmailOptOut).mockResolvedValue({ ok: true, optedOut: false });
  vi.mocked(sendResendEmail).mockResolvedValue({ providerId: 'provider-receipt' });
});
afterEach(() => vi.unstubAllEnvs());

describe('website workflow email', () => {
  it('sends the pinned template with agency signature and unsubscribe in HTML, text and headers', async () => {
    expect(await sendWebsiteWorkflowEmail(db(), job)).toEqual({ provider_id: 'provider-receipt', communication_id: id });
    const message = vi.mocked(sendResendEmail).mock.calls[0]![0];
    expect(message).toMatchObject({ to: job.email, purpose: 'marketing', requestId: `workflow:${id}`,
      subject: 'Hello Test Lead', signatureRows: rows });
    expect(message.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(renderEmailHtml(message.body, message.emailDesign, message)).toContain('/api/email/unsubscribe?token=');
    expect(emailPlainText(message.body, message.emailDesign, message)).toContain('/api/email/unsubscribe?token=');
    expect(logged).toMatchObject({ metadata: { delivery_status: 'accepted_by_provider', provider_message_id: 'provider-receipt' } });
  });
  it('does not send a changed template or an email that no longer matches the lead', async () => {
    await expect(sendWebsiteWorkflowEmail(db(), { ...job, template: 'follow_up:2' })).rejects.toThrow('changed');
    leadEmail = 'different@example.invalid';
    await expect(sendWebsiteWorkflowEmail(db(), job)).rejects.toThrow('no longer matches');
    expect(sendResendEmail).not.toHaveBeenCalled();
  });
  it('uses the latest saved revision when the rule explicitly selects it', async () => {
    vi.mocked(listSalesTemplates).mockResolvedValue([{ ...template, revision: 3, subject: 'Updated for {{contact_name}}' }]);
    await sendWebsiteWorkflowEmail(db(), { ...job, template: 'follow_up:latest' });
    expect(vi.mocked(sendResendEmail).mock.calls[0]![0].subject).toBe('Updated for Test Lead');
    expect(logged).toMatchObject({ metadata: { sales_template: { id: 'follow_up', revision: 3 } } });
  });
  it('uses the configured agency name in the marketing footer', async () => {
    vi.mocked(getOutreachSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, agency: 'Example Agency' });
    await sendWebsiteWorkflowEmail(db(), job);
    expect(vi.mocked(sendResendEmail).mock.calls[0]![0].body).toContain('\n\nExample Agency\n123 Example Street\n');
  });
  it('personalizes canvas text and buttons without changing the saved design', async () => {
    const text = { ...rows[0]!.columns[0]![0]!, id: 'personal', type: 'text' as const,
      document: documentFromText('Hello {{contact_name}} from {{agency_name}}') };
    const button = { ...rows[0]!.columns[0]![0]!, id: 'button', type: 'button' as const,
      text: 'Hello {{contact_name}}', href: 'https://example.invalid' };
    const design = { ...DEFAULT_EMAIL_DESIGN, rows: [{ ...rows[0]!, columns: [[rows[0]!.columns[0]![0]!, text, button]] }] };
    vi.mocked(listSalesTemplates).mockResolvedValue([{ ...template, email_design: design }]);
    await sendWebsiteWorkflowEmail(db(), job);
    const message = vi.mocked(sendResendEmail).mock.calls[0]![0];
    expect(renderEmailHtml(message.body, message.emailDesign, message)).toContain('Hello Test Lead from');
    expect(renderEmailHtml(message.body, message.emailDesign, message)).toContain('Hello Test Lead</a>');
    expect(JSON.stringify(design)).toContain('{{contact_name}}');
  });
  it('blocks unavailable or split canvas tags before sending', async () => {
    for (const text of ['Hello {{quote_link}}', 'Hello {{contact']) {
      const block = { ...rows[0]!.columns[0]![0]!, id: 'personal', type: 'text' as const, document: documentFromText(text) };
      vi.mocked(listSalesTemplates).mockResolvedValue([{ ...template, email_design: {
        ...DEFAULT_EMAIL_DESIGN, rows: [{ ...rows[0]!, columns: [[rows[0]!.columns[0]![0]!, block]] }],
      } }]);
      await expect(sendWebsiteWorkflowEmail(db(), job)).rejects.toThrow('canvas tag');
    }
    expect(sendResendEmail).not.toHaveBeenCalled();
  });
  it('does not send an archived or unsaved latest template', async () => {
    for (const unavailable of [{ ...template, archived: true }, { ...template, revision: 0 }]) {
      vi.mocked(listSalesTemplates).mockResolvedValue([unavailable]);
      await expect(sendWebsiteWorkflowEmail(db(), { ...job, template: 'follow_up:latest' })).rejects.toThrow('archived');
    }
    expect(sendResendEmail).not.toHaveBeenCalled();
  });
  it('rechecks lead-rule eligibility immediately before delivery', async () => {
    leadRuleEligible = false;
    await expect(sendWebsiteWorkflowEmail(db(), { ...job, checkLeadRule: true })).rejects.toThrow('changed before sending');
    expect(sendResendEmail).not.toHaveBeenCalled();
    leadRuleEligible = true;
    await sendWebsiteWorkflowEmail(db(), { ...job, checkLeadRule: true });
    expect(sendResendEmail).toHaveBeenCalledTimes(1);
  });
  it('sends scheduled client emails only after the final scheduled eligibility check', async () => {
    const clientJob = { id, clientId: id, email: job.email, template: job.template, checkScheduledRule: true as const };
    scheduledRuleEligible = false;
    await expect(sendWebsiteWorkflowEmail(db(), clientJob)).rejects.toThrow('changed before sending');
    expect(sendResendEmail).not.toHaveBeenCalled();
    scheduledRuleEligible = true;
    await sendWebsiteWorkflowEmail(db(), clientJob);
    expect(sendResendEmail).toHaveBeenCalledWith(expect.objectContaining({ clientId: id, subject: 'Hello Test Client' }), expect.anything());
    expect(logged).toMatchObject({ client_id: id, metadata: { lead_id: null } });
  });
  it('uses the assigned agent signature and stops if that signature cannot be loaded', async () => {
    vi.stubEnv('CRM_MULTI_AGENT_ENABLED', 'false');
    assignedAgent = id;
    vi.mocked(getAgentEmailSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, name: 'Assigned Agent', signature: 'Agent signature' });
    vi.mocked(getAgentSignatureFields).mockResolvedValue({ agent_name: 'Assigned Agent', agent_role: '', agency_name: 'Agency',
      agent_email: 'agent@example.invalid', agent_phone: '' });
    vi.mocked(listSalesTemplates).mockResolvedValue([{ ...template, subject: 'From {{agent_name}}' }]);
    await sendWebsiteWorkflowEmail(db(), job);
    expect(vi.mocked(sendResendEmail).mock.calls[0]![0].body).toContain('Agent signature');
    expect(vi.mocked(sendResendEmail).mock.calls[0]![0].subject).toBe('From Assigned Agent');
    vi.mocked(sendResendEmail).mockClear();
    vi.mocked(getAgentEmailSender).mockRejectedValue(new Error('Signature unavailable'));
    await expect(sendWebsiteWorkflowEmail(db(), job)).rejects.toThrow('Signature unavailable');
    expect(sendResendEmail).not.toHaveBeenCalled();
  });
  it('resolves agency tags in formatted signature blocks before sending', async () => {
    const item = { ...rows[0]!.columns[0]![0]!, id: 'details', type: 'text' as const,
      document: documentFromText('{{agency_name}}: {{agent_email}}') };
    vi.mocked(readSharedSignature).mockResolvedValue({ body: '{{agency_name}}',
      rows: [{ ...rows[0]!, columns: [[rows[0]!.columns[0]![0]!, item]] }], revision: 1 });
    await sendWebsiteWorkflowEmail(db(), job);
    const message = vi.mocked(sendResendEmail).mock.calls[0]![0];
    expect(renderEmailHtml(message.body, message.emailDesign, message)).toContain('reply@example.invalid');
    expect(emailPlainText(message.body, message.emailDesign, message)).toContain('reply@example.invalid');
    expect(JSON.stringify(message.signatureRows)).not.toContain('{{');
  });
  it('resolves inserted signature rows for the assigned agent or the unassigned agency', async () => {
    const item = { ...rows[0]!.columns[0]![0]!, id: 'details', type: 'text' as const,
      document: documentFromText('{{agent_name}}: {{agent_email}}') };
    const signatureRow: EmailRow = { id: 'signature', background: '#ffffff', signature: true, columns: [[item]] };
    const design = { ...DEFAULT_EMAIL_DESIGN, rows: [rows[0]!, signatureRow] };
    vi.mocked(listSalesTemplates).mockResolvedValue([{ ...template, email_design: design }]);
    await sendWebsiteWorkflowEmail(db(), job);
    let message = vi.mocked(sendResendEmail).mock.calls[0]![0];
    expect(renderEmailHtml(message.body, message.emailDesign, message)).toContain('reply@example.invalid');
    vi.stubEnv('CRM_MULTI_AGENT_ENABLED', 'true');
    assignedAgent = id;
    vi.mocked(getAgentEmailSender).mockResolvedValue({ ...DEFAULT_OUTREACH_SENDER, name: 'Assigned Agent', signature: 'Agent signature' });
    vi.mocked(getAgentSignatureFields).mockResolvedValue({ agent_name: 'Assigned Agent', agent_role: '', agency_name: 'Agency',
      agent_email: 'agent@example.invalid', agent_phone: '' });
    await sendWebsiteWorkflowEmail(db(), job);
    message = vi.mocked(sendResendEmail).mock.calls[1]![0];
    expect(renderEmailHtml(message.body, message.emailDesign, message)).toContain('Assigned Agent: <a href="mailto:agent@example.invalid"');
    expect(JSON.stringify(design)).toContain('{{agent_name}}');
  });
  it('does not send when record or unsubscribe restrictions block the recipient', async () => {
    vi.mocked(checkEmailOptOut).mockResolvedValue({ ok: true, optedOut: true });
    await expect(sendWebsiteWorkflowEmail(db(), job)).rejects.toThrow('unsubscribed');
    expect(sendResendEmail).not.toHaveBeenCalled();
  });
  it('does not send unresolved template fields', async () => {
    vi.mocked(listSalesTemplates).mockResolvedValue([{ ...template, email_body: 'Hello {{quote_link}}' }]);
    await expect(sendWebsiteWorkflowEmail(db(), job)).rejects.toThrow('quote_link');
    expect(sendResendEmail).not.toHaveBeenCalled();
  });
  it('reports an accepted provider receipt when conversation logging fails', async () => {
    logFails = true;
    await expect(sendWebsiteWorkflowEmail(db(), job)).rejects.toThrow('accepted by Resend');
    expect(sendResendEmail).toHaveBeenCalledTimes(1);
  });
});
