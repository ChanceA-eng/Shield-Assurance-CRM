import { hasSignatureRow, hasUnresolvedSalesFields, renderSalesFields, type EmailDesign, type EmailTextNode, type SalesFacts } from '@crm/shared';
import { resendConfiguration, sendResendEmail } from '@crm/shared/resend';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getOutreachSender } from './marketing-profile';
import { getAgentEmailSender, getAgentSignatureFields } from './agent-email-sender';
import { signatureDesignFields, signatureDesignHasFields } from './signature-fields';
import { marketingEnvelope } from './marketing-email';
import { checkEmailOptOut } from './message-delivery';
import { agencySignatureFields, readSharedSignature, resolveAgencySignature, signatureRowsFields } from './shared-signature';
import { listSalesTemplates, renderSalesTemplate } from './sales-templates';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';
import { readAgencyTagFields } from './agency-information';

function renderWorkflowDesign(design: EmailDesign | undefined, facts: SalesFacts): EmailDesign | undefined {
  if (!design?.rows) return design;
  const replace = (text: string): string => {
    const rendered = renderSalesFields(text, facts);
    if (hasUnresolvedSalesFields(rendered)) throw new WorkspaceError('A canvas tag is unavailable or split across styles. Review the template before sending.', 409);
    return rendered;
  };
  const node = (value: EmailTextNode): EmailTextNode => ({
    ...value, ...(value.text === undefined ? {} : { text: replace(value.text) }),
    ...(value.content ? { content: value.content.map(node) } : {}),
  });
  return { ...design, rows: design.rows.map((row) => ({ ...row, columns: row.columns.map((column) => column.map((block) => ({
    ...block, ...(block.document ? { document: { ...node(block.document), type: 'doc' as const } } : {}),
    ...(block.text === undefined ? {} : { text: replace(block.text) }),
    ...(block.alt === undefined ? {} : { alt: replace(block.alt) }),
  }))) })) };
}

export async function sendWebsiteWorkflowEmail(
  db: SupabaseClient,
  job: { id: string; email: string; template: string; checkLeadRule?: true; checkScheduledRule?: true }
    & ({ leadId: string; clientId?: never } | { clientId: string; leadId?: never }),
): Promise<{ provider_id: string; communication_id: string }> {
  const [templateId, revisionText] = job.template.split(':');
  const templates = await listSalesTemplates(db);
  const template = templates.find((item) => item.id === templateId && item.revision > 0
    && (revisionText === 'latest' || item.revision === Number(revisionText)) && !item.archived);
  if (!template) throw new WorkspaceError('The selected email template changed or was archived. Update the rule before sending.', 409);

  const record = job.leadId
    ? await db.from('leads').select('id,full_name,email,business,line_of_business,archived_at,agent_user_id,account_id').eq('id', job.leadId).maybeSingle()
    : await db.from('clients').select('id,full_name,email,agent_user_id').eq('id', job.clientId).maybeSingle();
  if (record.error) throw databaseError(record.error);
  if (!record.data || ('archived_at' in record.data && record.data.archived_at) || record.data.email?.trim().toLowerCase() !== job.email) {
    throw new WorkspaceError('The email no longer matches an active contact.', 409);
  }
  const sender = await getOutreachSender(db);
  // An assigned agent's own signature is used; otherwise the agency signs.
  const assigned = record.data.agent_user_id ? await getAgentEmailSender(db, record.data.agent_user_id) : null;
  const assignedFields = assigned && record.data.agent_user_id ? await getAgentSignatureFields(db, record.data.agent_user_id) : null;
  const facts: SalesFacts = {
    contact_name: record.data.full_name, business_name: 'business' in record.data && typeof record.data.business === 'string' ? record.data.business || undefined : undefined,
    insurance_interest: 'line_of_business' in record.data && typeof record.data.line_of_business === 'string' && record.data.line_of_business !== 'General Request'
      ? record.data.line_of_business || undefined : undefined,
    agent_name: assignedFields?.agent_name ?? assigned?.name ?? sender.agency, agency_name: sender.agency,
  };
  const rendered = renderSalesTemplate(template, 'email', facts);
  if (rendered.missing.length) throw new WorkspaceError(`The template needs details unavailable from this request: ${rendered.missing.join(', ')}.`, 409);

  const shared = await readSharedSignature(db);
  const configuration = resendConfiguration(process.env);
  const agencyFields = { ...agencySignatureFields(sender, configuration.replyTo ?? ''), ...await readAgencyTagFields(db) };
  let signature = assigned?.signature ?? sender.agency;
  if (shared && !assigned) {
    signature = resolveAgencySignature(shared, sender, configuration.replyTo ?? '', agencyFields);
    if (!signature) throw new WorkspaceError('Add the agency name to the agency signature before sending.', 409);
  }
  const signatureInDesign = hasSignatureRow(template.email_design?.rows);
  if (!assigned && !shared && !signatureInDesign) throw new WorkspaceError('Ask an administrator to save an agency signature before sending.', 409);
  const signatureDesign = signatureDesignHasFields(template.email_design)
    ? signatureDesignFields(template.email_design, assignedFields ?? agencyFields)
    : template.email_design;
  const emailDesign = renderWorkflowDesign(signatureDesign, facts);
  const body = signatureInDesign ? rendered.body : `${rendered.body}\n\n-- \n${signature}`;
  const envelope = marketingEnvelope(job.email, body, sender.agency);
  const optOut = await checkEmailOptOut(db, job.email);
  if (!optOut.ok) throw new WorkspaceError(optOut.message, optOut.status);
  if (optOut.optedOut) throw new WorkspaceError('This recipient unsubscribed or is suppressed from email.', 403);
  const clientId = job.clientId ?? ('account_id' in record.data && typeof record.data.account_id === 'string' ? record.data.account_id : null);
  if (job.checkLeadRule) {
    const eligibility = await db.rpc('check_lead_email_workflow', { p_job: job.id, p_email: job.email });
    if (eligibility.error) throw databaseError(eligibility.error);
    if (eligibility.data !== true) throw new WorkspaceError('The lead, audience or rule changed before sending.', 409);
  }
  if (job.checkScheduledRule) {
    const eligibility = await db.rpc('check_scheduled_email_workflow', { p_job: job.id, p_email: job.email });
    if (eligibility.error) throw databaseError(eligibility.error);
    if (eligibility.data !== true) throw new WorkspaceError('The scheduled contact, audience or rule changed before sending.', 409);
  }
  const accepted = await sendResendEmail({
    to: job.email, subject: rendered.subject, body: envelope.body, headers: envelope.headers,
    purpose: 'marketing', requestId: `workflow:${job.id}`, leadId: job.leadId,
    clientId: clientId ?? undefined, emailDesign,
    ...(!signatureInDesign && assigned ? { signatureDocument: assigned.signatureDocument, signatureRows: assigned.signatureRows } : {}),
    ...(!signatureInDesign && !assigned && shared ? { signatureRows: signatureRowsFields(shared.rows, agencyFields) } : {}),
  }, configuration);

  const logged = await db.from('communication_log').insert({
    client_id: clientId, channel: 'email', direction: 'outbound',
    subject: rendered.subject, body: envelope.body, automation_type: 'workflow', sent_at: new Date().toISOString(),
    metadata: { to: job.email, lead_id: job.leadId ?? null, delivery_status: 'accepted_by_provider', request_id: `workflow:${job.id}`,
      provider: 'resend', provider_message_id: accepted.providerId, sales_template: { id: template.id, revision: template.revision } },
  }).select('id').single();
  if (logged.error || !logged.data?.id) {
    throw new Error(`Email was accepted by Resend, but conversation history could not be saved. Do not resend: ${logged.error?.message ?? 'no receipt returned'}`);
  }
  return { provider_id: accepted.providerId, communication_id: logged.data.id };
}
