import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseError } from './workspace-api';
import { WorkspaceError } from './record-scope';
import { isRecord, isUuid } from './workspace-validation';
import type { EmailCampaignAction, EmailCampaignDraft, EmailCampaignFilter } from './email-campaigns';
import { requireMarketingConsent } from './marketing-email';

function matchesFilter(lead: Record<string, unknown>, filter: EmailCampaignFilter): boolean {
  const value = String(lead[filter.field] ?? '').toLowerCase();
  const expected = filter.value.trim().toLowerCase();
  if (filter.operator === 'equals') return value === expected;
  if (filter.operator === 'not_equals') return value !== expected;
  return Boolean(expected) && value.includes(expected);
}

function birthdayMatches(value: unknown): boolean {
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(value) && value.slice(5) === new Date().toISOString().slice(5, 10);
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (/(?:birth|dob|date_of_birth)/i.test(key) && birthdayMatches(nested)) return true;
      if (birthdayMatches(nested)) return true;
    }
  }
  return false;
}

export async function enrollCampaignTriggerCandidates(
  db: SupabaseClient,
  campaign: EmailCampaignDraft,
): Promise<string[]> {
  if (!campaign.enabled || campaign.status !== 'launched') return [];
  const result = await db.from('leads')
    .select('id,full_name,email,status,industry,business,agent_user_id,created_at,form_payload,archived_at')
    .is('archived_at', null).limit(1000)
    .returns<Array<Record<string, unknown>>>();
  if (result.error) throw databaseError(result.error);
  const candidates = (result.data ?? []).filter((lead) =>
    typeof lead.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)
    && (campaign.trigger_definition.type === 'birthday' ? birthdayMatches(lead.form_payload) : true)
    && (campaign.trigger_definition.type === 'holiday'
      ? Boolean(campaign.trigger_definition.start_at
        && campaign.trigger_definition.start_at.slice(0, 10) === new Date().toISOString().slice(0, 10))
      : true)
    && campaign.targeting_rules.every((filter) => matchesFilter(lead, filter))
    && (!campaign.actions.length || campaign.actions.some((action) => action.enabled)));
  const enrolled: string[] = [];
  for (const lead of candidates) {
    if (!isUuid(lead.id)) continue;
    const saved = await db.from('email_campaign_enrollments').upsert(
      { campaign_id: campaign.id, lead_id: lead.id, status: 'active', enrolled_stage: lead.status },
      { onConflict: 'campaign_id,lead_id', ignoreDuplicates: true },
    ).select('lead_id').maybeSingle();
    if (saved.error) throw databaseError(saved.error);
    if (saved.data && typeof lead.id === 'string') enrolled.push(lead.id);
  }
  return enrolled;
}

export async function scheduleCampaignEnrollment(
  db: SupabaseClient,
  campaign: EmailCampaignDraft,
  actor: string,
  recipients: Array<{ leadId?: string | null; clientId?: string | null; name: string; email: string }>,
): Promise<number> {
  let count = 0;
  for (const recipient of recipients) {
    const leadId = recipient.leadId ?? null;
    const clientId = leadId ? null : recipient.clientId ?? null;
    if (!leadId && !clientId) throw new WorkspaceError('Every campaign recipient needs a lead or account.', 400);
    let enrolledStage: string | null = null;
    if (leadId) {
      const leadState = await db.from('leads').select('status').eq('id', leadId).maybeSingle();
      if (leadState.error) throw databaseError(leadState.error);
      enrolledStage = leadState.data?.status ?? null;
    }
    const enrollment = await db.from('email_campaign_enrollments').upsert(
      { campaign_id: campaign.id, lead_id: leadId, client_id: clientId, status: 'active', enrolled_stage: enrolledStage },
      { onConflict: leadId ? 'campaign_id,lead_id' : 'campaign_id,client_id', ignoreDuplicates: true },
    ).select('campaign_id').maybeSingle();
    if (enrollment.error) throw databaseError(enrollment.error);
    if (!enrollment.data) continue;
    if (campaign.classification === 'marketing') await requireMarketingConsent(db, recipient.email);
    for (const action of campaign.actions.filter((item) => item.enabled)) {
      const due = new Date((campaign.send_at ? Date.parse(campaign.send_at) : Date.now()) + action.day * 86_400_000);
      if (action.type === 'email') {
        if (!action.template || !action.subject.trim() || !action.body.trim()) {
          throw new WorkspaceError('Every email action needs a subject and body before activation.', 400);
        }
      }
      if (action.type === 'task') {
        const task = await db.from('tasks').insert({
          subject: action.task_subject || `Follow up with ${recipient.name}`,
          description: action.task_description || `Campaign: ${campaign.name}`,
          due_date: due.toISOString().slice(0, 10), status: 'open', priority: 'medium',
          ...(leadId ? { related_type: 'lead', related_id: leadId } : { related_type: 'client', related_id: clientId, account_id: clientId }),
          assignee: actor,
        }).select('id').single();
        if (task.error) throw databaseError(task.error);
        continue;
      }
      count += 1;
      const scheduled = await db.from('scheduled_messages').insert({
        lead_id: leadId, client_id: clientId, send_at: due.toISOString(), channel: 'email',
        subject: action.subject, body: action.body, status: 'pending', agent_user_id: actor,
        gmail_connection_id: action.gmail_connection_id ?? null,
        approved_sender: action.approved_sender ?? null, approved_recipient: recipient.email,
        sales_template: action.template, email_provider: campaign.provider,
        campaign_classification: campaign.classification, campaign_id: campaign.id,
        preheader: action.preheader ?? '', auto_send_enabled: true,
        automation_type: 'campaign',
      }).select('id').single();
      if (scheduled.error) throw databaseError(scheduled.error);
    }
  }
  return count;
}

export function parseCampaignActions(value: unknown): EmailCampaignAction[] {
  if (!Array.isArray(value) || value.length > 12) throw new WorkspaceError('Use 1-12 campaign actions.', 400);
  return value.map((item, index) => {
    if (!isRecord(item) || !['email', 'task'].includes(String(item.type))
      || !Number.isInteger(item.day) || Number(item.day) < 0 || Number(item.day) > 365
      || typeof item.enabled !== 'boolean') {
      throw new WorkspaceError(`Campaign action ${index + 1} is invalid.`, 400);
    }
    if (item.type === 'email' && (!isRecord(item.template) || typeof item.subject !== 'string'
      || typeof item.body !== 'string' || typeof item.preheader !== 'string')) {
      throw new WorkspaceError(`Email action ${index + 1} needs content.`, 400);
    }
    if (item.type === 'task' && typeof item.task_subject !== 'string') {
      throw new WorkspaceError(`Task action ${index + 1} needs a title.`, 400);
    }
    return item as EmailCampaignAction;
  });
}
