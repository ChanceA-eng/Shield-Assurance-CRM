import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseError } from './workspace-api';
import type { EmailCampaignDraft } from './email-campaigns';
import { enrollCampaignTriggerCandidates, scheduleCampaignEnrollment } from './email-campaign-automation';

function triggerMatches(campaign: EmailCampaignDraft, lead: { created_at: string; status: string }): boolean {
  const trigger = campaign.trigger_definition;
  if (trigger.type === 'manual') return false;
  if (trigger.type === 'new_lead') {
    const evaluated = Date.parse(campaign.last_evaluated_at ?? campaign.created_at);
    return Date.parse(lead.created_at) > evaluated;
  }
  if (trigger.type === 'stage_change') return !trigger.value || lead.status === trigger.value;
  if (trigger.type === 'holiday') {
    return Boolean(trigger.start_at && new Date(trigger.start_at).toISOString().slice(0, 10) <= new Date().toISOString().slice(0, 10));
  }
  return true;
}

export async function processCampaignTriggers(db: SupabaseClient): Promise<{ campaigns: number; enrolled: number }> {
  const campaigns = await db.from('email_campaign_drafts').select('*').eq('status', 'launched').eq('enabled', true)
    .returns<EmailCampaignDraft[]>();
  if (campaigns.error) throw databaseError(campaigns.error);
  let enrolled = 0;
  for (const campaign of campaigns.data ?? []) {
    const ids = await enrollCampaignTriggerCandidates(db, campaign);
    if (ids.length) {
      const leads = ids.length ? await db.from('leads').select('id,full_name,email,created_at,status').in('id', ids) : { data: [], error: null };
      if (leads.error) throw databaseError(leads.error);
      const matching = (leads.data ?? []).filter((lead) =>
        triggerMatches(campaign, lead) && typeof lead.email === 'string')
        .map((lead) => ({ leadId: lead.id, name: lead.full_name, email: lead.email as string }));
      const inserted = await scheduleCampaignEnrollment(db, campaign, campaign.created_by, matching);
      enrolled += inserted;
    }
    const evaluated = await db.from('email_campaign_drafts').update({ last_evaluated_at: new Date().toISOString() })
      .eq('id', campaign.id).eq('status', 'launched');
    if (evaluated.error) throw databaseError(evaluated.error);
  }
  return { campaigns: campaigns.data?.length ?? 0, enrolled };
}
