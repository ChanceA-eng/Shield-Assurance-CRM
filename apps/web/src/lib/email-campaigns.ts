import type { SupabaseClient } from '@supabase/supabase-js';
import type { SalesTemplate } from '@crm/shared';
import { isRecord, isUuid } from './workspace-validation';
import { WorkspaceError } from './record-scope';
import { databaseError } from './workspace-api';

export type EmailCampaignProvider = 'gmail' | 'resend';
export type EmailCampaignClassification = 'transactional' | 'marketing';
export type EmailCampaignStatus = 'draft' | 'review' | 'scheduled' | 'launched' | 'completed' | 'archived';
export type EmailCampaignTriggerType = 'manual' | 'new_lead' | 'stage_change' | 'birthday' | 'holiday';
export interface EmailCampaignFilter { id: string; field: 'status' | 'line_of_business' | 'agent_user_id' | 'business';
  operator: 'equals' | 'not_equals' | 'contains'; value: string }
export type EmailCampaignAction = {
  id: string; type: 'email'; day: number; enabled: boolean; subject: string; body: string; preheader: string;
  template: { id: string; revision: number; email_design?: SalesTemplate['email_design'] };
  gmail_connection_id?: string | null; approved_sender?: Record<string, unknown> | null;
} | {
  id: string; type: 'task'; day: number; enabled: boolean; task_subject: string; task_description: string;
};
export interface EmailCampaignTrigger { type: EmailCampaignTriggerType; value: string; start_at?: string }
export interface EmailCampaignStopConditions { reply: boolean; unsubscribe: boolean; stage_change: boolean; appointment: boolean }

export interface EmailCampaignAudience {
  leadId?: string | null;
  clientId?: string | null;
  name: string;
  email: string;
}

export interface EmailCampaignMessage {
  leadId?: string | null;
  clientId?: string | null;
  subject: string;
  body: string;
  citedSignals: string[];
}

export function campaignRecipientKey(target: { leadId?: string | null; clientId?: string | null }): string {
  return target.leadId ? `lead:${target.leadId}` : `client:${target.clientId}`;
}

export interface EmailCampaignDraft {
  id: string;
  created_by: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger_definition: EmailCampaignTrigger;
  targeting_rules: EmailCampaignFilter[];
  actions: EmailCampaignAction[];
  stop_conditions: EmailCampaignStopConditions;
  enrolled_count: number;
  last_evaluated_at: string | null;
  status: EmailCampaignStatus;
  provider: EmailCampaignProvider;
  classification: EmailCampaignClassification;
  sender_accounts: string[];
  daily_limit: number;
  send_at: string | null;
  timezone: string;
  tracking_enabled: boolean;
  audience: EmailCampaignAudience[];
  template_snapshot: SalesTemplate | null;
  message_drafts: EmailCampaignMessage[];
  preheader: string;
  provider_campaign_id: string | null;
  acknowledged: boolean;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

function provider(value: unknown): EmailCampaignProvider {
  if (value === 'gmail' || value === 'resend') return value;
  throw new WorkspaceError('Choose an email provider.', 400);
}

function classification(value: unknown): EmailCampaignClassification {
  if (value === 'transactional' || value === 'marketing') return value;
  throw new WorkspaceError('Classify the campaign as transactional or marketing.', 400);
}

export function parseEmailCampaignInput(value: unknown): Omit<EmailCampaignDraft, 'id' | 'created_by' | 'created_at' | 'updated_at'
  | 'provider_campaign_id' | 'last_error'> {
  if (!isRecord(value)) throw new WorkspaceError('Campaign details are required.', 400);
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (name.length > 120) throw new WorkspaceError('Campaign name must be at most 120 characters.', 400);
  const description = typeof value.description === 'string' ? value.description.trim() : '';
  if (description.length > 500) throw new WorkspaceError('Campaign description must be at most 500 characters.', 400);
  if (typeof value.enabled !== 'boolean') throw new WorkspaceError('Choose whether the campaign is active.', 400);
  if (!isRecord(value.trigger_definition) || !['manual', 'new_lead', 'stage_change', 'birthday', 'holiday'].includes(String(value.trigger_definition.type))
    || typeof value.trigger_definition.value !== 'string') {
    throw new WorkspaceError('Choose a campaign trigger.', 400);
  }
  if (!Array.isArray(value.targeting_rules) || value.targeting_rules.length > 12 || value.targeting_rules.some((rule) =>
    !isRecord(rule) || typeof rule.id !== 'string' || !['status', 'line_of_business', 'agent_user_id', 'business'].includes(String(rule.field))
    || !['equals', 'not_equals', 'contains'].includes(String(rule.operator)) || typeof rule.value !== 'string'
  )) throw new WorkspaceError('Campaign targeting rules are invalid.', 400);
  if (!Array.isArray(value.actions)) throw new WorkspaceError('Campaign actions are required.', 400);
  const stopConditions = value.stop_conditions;
  if (!isRecord(stopConditions) || !['reply', 'unsubscribe', 'stage_change', 'appointment']
    .every((key) => typeof stopConditions[key] === 'boolean')) {
    throw new WorkspaceError('Campaign stop conditions are invalid.', 400);
  }
  if (typeof value.status !== 'string' || !['draft', 'review'].includes(value.status)) {
    throw new WorkspaceError('Choose whether to save this campaign as a draft or for review.', 400);
  }
  if (!Array.isArray(value.sender_accounts) || value.sender_accounts.length > 20
    || value.sender_accounts.some((email) => typeof email !== 'string' || email.length > 254)) {
    throw new WorkspaceError('Choose at most 20 sender addresses.', 400);
  }
  if (!Number.isInteger(value.daily_limit) || Number(value.daily_limit) < 1 || Number(value.daily_limit) > 50) {
    throw new WorkspaceError('Daily limit must be between 1 and 50.', 400);
  }
  const sendAt = value.send_at === null || value.send_at === undefined ? null : String(value.send_at);
  if (sendAt && !Number.isFinite(Date.parse(sendAt))) throw new WorkspaceError('Choose a valid schedule.', 400);
  const timezone = typeof value.timezone === 'string' ? value.timezone : '';
  if (!timezone || timezone.length > 80) throw new WorkspaceError('Choose a valid time zone.', 400);
  if (typeof value.tracking_enabled !== 'boolean' || typeof value.acknowledged !== 'boolean') {
    throw new WorkspaceError('Choose the tracking and acknowledgement settings.', 400);
  }
  const validTarget = (item: Record<string, unknown>): boolean =>
    (isUuid(item.leadId) && (item.clientId === undefined || item.clientId === null))
    || (isUuid(item.clientId) && (item.leadId === undefined || item.leadId === null));
  if (!Array.isArray(value.audience) || value.audience.length > 1000 || value.audience.some((item) =>
    !isRecord(item) || !validTarget(item) || typeof item.name !== 'string' || typeof item.email !== 'string'
  )) throw new WorkspaceError('Choose a valid campaign audience.', 400);
  if (!Array.isArray(value.message_drafts) || value.message_drafts.length > 1000 || value.message_drafts.some((item) =>
    !isRecord(item) || !validTarget(item) || typeof item.subject !== 'string' || typeof item.body !== 'string'
      || !Array.isArray(item.citedSignals) || item.citedSignals.some((signal) => typeof signal !== 'string')
  )) throw new WorkspaceError('Campaign previews are invalid. Prepare them again.', 400);
  const preheader = typeof value.preheader === 'string' ? value.preheader.trim() : '';
  if (preheader.length > 250) throw new WorkspaceError('Preheader must be at most 250 characters.', 400);
  if (value.template_snapshot !== null && !isRecord(value.template_snapshot)) {
    throw new WorkspaceError('The selected email design is invalid.', 400);
  }
  return {
    name,
    description,
    enabled: value.enabled,
    trigger_definition: value.trigger_definition as unknown as EmailCampaignTrigger,
    targeting_rules: value.targeting_rules as EmailCampaignFilter[],
    actions: value.actions as EmailCampaignAction[],
    stop_conditions: stopConditions as unknown as EmailCampaignStopConditions,
    enrolled_count: typeof value.enrolled_count === 'number' ? value.enrolled_count : 0,
    last_evaluated_at: typeof value.last_evaluated_at === 'string' ? value.last_evaluated_at : null,
    status: value.status as 'draft' | 'review',
    provider: provider(value.provider),
    classification: classification(value.classification),
    sender_accounts: [...new Set(value.sender_accounts.map((email) => String(email).trim().toLowerCase()).filter(Boolean))],
    daily_limit: Number(value.daily_limit),
    send_at: sendAt ? new Date(sendAt).toISOString() : null,
    timezone,
    tracking_enabled: value.tracking_enabled,
    audience: value.audience as EmailCampaignAudience[],
    template_snapshot: value.template_snapshot as SalesTemplate | null,
    message_drafts: value.message_drafts as EmailCampaignMessage[],
    preheader,
    acknowledged: value.acknowledged,
  };
}

export async function readEmailCampaignDraft(
  db: SupabaseClient,
  actor: string,
  id: string,
): Promise<EmailCampaignDraft> {
  if (!isUuid(id)) throw new WorkspaceError('Choose a valid campaign draft.', 400);
  const result = await db.from('email_campaign_drafts').select('*').eq('id', id).eq('created_by', actor).single<EmailCampaignDraft>();
  if (result.error) throw databaseError(result.error);
  return result.data;
}
