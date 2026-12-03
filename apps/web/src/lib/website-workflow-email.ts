import { hasSignatureRow } from '@crm/shared';
import { resendConfiguration, sendResendEmail } from '@crm/shared/resend';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getOutreachSender } from './marketing-profile';
import { agencyEnabled } from './agency-membership';
import { getAgentEmailSender, getAgentSignatureFields } from './agent-email-sender';
import { signatureDesignFields, signatureDesignHasFields } from './signature-fields';
import { marketingEnvelope, requireMarketingConsent } from './marketing-email';
import { resolveOutboundEmailRecipient } from './message-delivery';
import { agencySignatureFields, readSharedSignature, resolveAgencySignature, signatureRowsFields } from './shared-signature';
import { listSalesTemplates, renderSalesTemplate } from './sales-templates';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';

export async function sendWebsiteWorkflowEmail(
  db: SupabaseClient,
  job: { id: string; leadId: string; email: string; template: string },
): Promise<{ provider_id: string; communication_id: string }> {
  const [templateId, revisionText] = job.template.split(':');
  const templates = await listSalesTemplates(db);
  const template = templates.find((item) => item.id === templateId && item.revision === Number(revisionText) && !item.archived);
  if (!template) throw new WorkspaceError('The selected email template changed or was archived. Update the rule before sending.', 409);

  const lead = await db.from('leads').select('id,full_name,email,business,line_of_business,account_id,archived_at,agent_user_id')
    .eq('id', job.leadId).maybeSingle();
  if (lead.error) throw databaseError(lead.error);
  if (!lead.data || lead.data.archived_at || lead.data.email?.trim().toLowerCase() !== job.email) {
    throw new WorkspaceError('The submitted email no longer matches an active lead.', 409);
  }
  const sender = await getOutreachSender(db);
  // An assigned agent's own signature is used; otherwise the agency signs.
  const assigned = lead.data.agent_user_id && agencyEnabled()
    ? await getAgentEmailSender(db, lead.data.agent_user_id) : null;
  const rendered = renderSalesTemplate(template, 'email', {
    contact_name: lead.data.full_name, business_name: lead.data.business || undefined,
    insurance_interest: lead.data.line_of_business && lead.data.line_of_business !== 'General Request' ? lead.data.line_of_business : undefined,
    agent_name: assigned?.name ?? sender.agency, agency_name: sender.agency,
  });
  if (rendered.missing.length) throw new WorkspaceError(`The template needs details unavailable from this request: ${rendered.missing.join(', ')}.`, 409);

  const shared = await readSharedSignature(db);
  const configuration = resendConfiguration(process.env);
  let signature = assigned?.signature ?? sender.agency;
  if (shared && !assigned) {
    signature = resolveAgencySignature(shared, sender, configuration.replyTo ?? '');
    if (!signature) throw new WorkspaceError('Add the agency name to the agency signature before sending.', 409);
  }
  const signatureInDesign = hasSignatureRow(template.email_design?.rows);
  const emailDesign = signatureDesignHasFields(template.email_design)
    ? signatureDesignFields(template.email_design, assigned && lead.data.agent_user_id
      ? await getAgentSignatureFields(db, lead.data.agent_user_id)
      : agencySignatureFields(sender, configuration.replyTo ?? ''))
    : template.email_design;
  const body = signatureInDesign ? rendered.body : `${rendered.body}\n\n-- \n${signature}`;
  const envelope = marketingEnvelope(job.email, body);
  const recipient = await resolveOutboundEmailRecipient(db, { leadId: job.leadId, to: job.email });
  if (!recipient.ok) throw new WorkspaceError(recipient.message, recipient.status);
  await requireMarketingConsent(db, job.email);
  const accepted = await sendResendEmail({
    to: job.email, subject: rendered.subject, body: envelope.body, headers: envelope.headers,
    purpose: 'marketing', requestId: `workflow:${job.id}`, leadId: job.leadId,
    clientId: recipient.recipient.clientId ?? undefined, emailDesign,
    ...(!signatureInDesign && assigned ? { signatureDocument: assigned.signatureDocument, signatureRows: assigned.signatureRows } : {}),
    ...(!signatureInDesign && !assigned && shared ? { signatureRows: signatureRowsFields(shared.rows, agencySignatureFields(sender, configuration.replyTo ?? '')) } : {}),
  }, configuration);

  const logged = await db.from('communication_log').insert({
    client_id: recipient.recipient.clientId, channel: 'email', direction: 'outbound',
    subject: rendered.subject, body: envelope.body, automation_type: 'workflow', sent_at: new Date().toISOString(),
    metadata: { to: job.email, lead_id: job.leadId, delivery_status: 'accepted_by_provider', request_id: `workflow:${job.id}`,
      provider: 'resend', provider_message_id: accepted.providerId, sales_template: { id: template.id, revision: template.revision } },
  }).select('id').single();
  if (logged.error || !logged.data?.id) {
    throw new Error(`Email was accepted by Resend, but conversation history could not be saved. Do not resend: ${logged.error?.message ?? 'no receipt returned'}`);
  }
  return { provider_id: accepted.providerId, communication_id: logged.data.id };
}
