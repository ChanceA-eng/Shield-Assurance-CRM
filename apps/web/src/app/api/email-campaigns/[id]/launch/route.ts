import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { readEmailCampaignDraft } from '../../../../../lib/email-campaigns';
import { getOwnGmailConnection } from '../../../../../lib/gmail-provider';
import { getAgentEmailSender, getAgentSignatureFields } from '../../../../../lib/agent-email-sender';
import { requireMarketingConsent } from '../../../../../lib/marketing-email';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { requireTeamPermission } from '../../../../../lib/team-request-access';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { signatureDesignHasFields } from '../../../../../lib/signature-fields';
import { resendConfiguration, resendConfigured } from '@crm/shared/resend';

interface RouteContext { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'campaigns.send');
    const body = await workspaceBody(request);
    if (body.acknowledged !== true) throw new WorkspaceError('Review the campaign and confirm the send classification first.', 400);
    const { id } = await context.params;
    const campaign = await readEmailCampaignDraft(db, session.user.id, id);
    if (campaign.status !== 'draft' && campaign.status !== 'review') {
      throw new WorkspaceError('This campaign is already scheduled or launched.', 409);
    }
    if (!campaign.name.trim() || !campaign.message_drafts.length || campaign.message_drafts.length !== campaign.audience.length) {
      throw new WorkspaceError('Complete the campaign name, audience and previews before scheduling.', 400);
    }
    if (campaign.classification !== 'transactional' && campaign.classification !== 'marketing') {
      throw new WorkspaceError('Classify every email before scheduling.', 400);
    }
    if (campaign.provider === 'instantly') {
      throw new WorkspaceError('Stage this campaign in its Instantly sending flow.', 409);
    }
    if (campaign.provider === 'resend' && !resendConfigured(resendConfiguration(process.env))) {
      throw new WorkspaceError('Agency email is not ready. Choose another provider or configure it in Account settings.', 409);
    }

    const sender = await getAgentEmailSender(db, session.user.id);
    const connection = campaign.provider === 'gmail' ? await getOwnGmailConnection(db, session.user.id) : null;
    if (campaign.provider === 'gmail' && connection?.status !== 'connected') {
      throw new WorkspaceError('Connect your Gmail mailbox or choose a different provider.', 409);
    }
    const audience = new Map(campaign.audience.map((lead) => [lead.leadId, lead]));
    for (const lead of campaign.audience) {
      if (!lead.email) throw new WorkspaceError(`Add an email address for ${lead.name}.`, 409);
      if (campaign.classification === 'marketing') await requireMarketingConsent(db, lead.email);
    }
    const signatureFields = signatureDesignHasFields(campaign.template_snapshot?.email_design)
      ? await getAgentSignatureFields(db, session.user.id) : undefined;
    const start = Date.parse(campaign.send_at ?? '') || Date.now();
    const perDay = campaign.daily_limit;
    const scheduled = campaign.message_drafts.map((message, index) => {
      const recipient = audience.get(message.leadId);
      if (!recipient) throw new WorkspaceError('The campaign audience changed. Refresh the previews.', 409);
      const day = Math.floor(index / perDay);
      const sendAt = new Date(start + day * 86_400_000).toISOString();
      return {
        lead_id: message.leadId,
        send_at: sendAt,
        subject: message.subject,
        body: message.body,
        agent_user_id: session.user.id,
        gmail_connection_id: connection?.id ?? '',
        approved_sender: { ...sender, signatureFields },
        approved_recipient: recipient.email,
        sales_template: campaign.template_snapshot
          ? { id: campaign.template_snapshot.id, revision: campaign.template_snapshot.revision, email_design: campaign.template_snapshot.email_design }
          : null,
        email_provider: campaign.provider,
        campaign_classification: campaign.classification,
        body_document: null,
        preheader: campaign.preheader,
      };
    });
    const result = await db.rpc('schedule_email_campaign', { p_actor: session.user.id, p_campaign: id, p_rows: scheduled });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ status: 'scheduled', count: scheduled.length });
  } catch (error) {
    return workspaceApiError(error, 'email-campaigns/launch');
  }
}
