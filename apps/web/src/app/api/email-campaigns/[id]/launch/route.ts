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
import { parseCampaignActions, scheduleCampaignEnrollment } from '../../../../../lib/email-campaign-automation';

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
    if (!campaign.name.trim() || !campaign.enabled || !campaign.actions.length
      || (campaign.trigger_definition.type === 'manual' && !campaign.message_drafts.length)) {
      throw new WorkspaceError('Complete the campaign name, audience and previews before scheduling.', 400);
    }
    if (campaign.classification !== 'transactional' && campaign.classification !== 'marketing') {
      throw new WorkspaceError('Classify every email before scheduling.', 400);
    }
    if (campaign.provider === 'resend' && !resendConfigured(resendConfiguration(process.env))) {
      throw new WorkspaceError('Agency email is not ready. Choose another provider or configure it in Account settings.', 409);
    }

    const sender = await getAgentEmailSender(db, session.user.id);
    const connection = campaign.provider === 'gmail' ? await getOwnGmailConnection(db, session.user.id) : null;
    if (campaign.provider === 'gmail' && connection?.status !== 'connected') {
      throw new WorkspaceError('Connect your Gmail mailbox or choose a different provider.', 409);
    }
    for (const lead of campaign.audience) {
      if (!lead.email) throw new WorkspaceError(`Add an email address for ${lead.name}.`, 409);
      if (campaign.classification === 'marketing') await requireMarketingConsent(db, lead.email);
    }
    const signatureFields = signatureDesignHasFields(campaign.template_snapshot?.email_design)
      ? await getAgentSignatureFields(db, session.user.id) : undefined;
    const actions = parseCampaignActions(campaign.actions);
    const updatedActions = actions.map((action) => {
      if (action.type !== 'email') return action;
      return {
        ...action,
        template: campaign.template_snapshot
          ? { id: campaign.template_snapshot.id, revision: campaign.template_snapshot.revision, email_design: campaign.template_snapshot.email_design }
          : action.template,
        approved_sender: { ...sender, signatureFields },
        gmail_connection_id: connection?.id ?? null,
      };
    });
    const activated = await db.from('email_campaign_drafts').update({
      status: 'launched', enabled: true, actions: updatedActions, last_evaluated_at: new Date().toISOString(),
    }).eq('id', id).eq('created_by', session.user.id).select('*').single();
    if (activated.error) throw databaseError(activated.error);
    const activeCampaign = activated.data as typeof campaign;
    const scheduledCount = campaign.trigger_definition.type === 'manual'
      ? await scheduleCampaignEnrollment(db, activeCampaign, session.user.id, campaign.audience)
      : 0;
    return NextResponse.json({ status: 'launched', count: scheduledCount, scheduledRecipients: campaign.audience.length });
  } catch (error) {
    return workspaceApiError(error, 'email-campaigns/launch');
  }
}
