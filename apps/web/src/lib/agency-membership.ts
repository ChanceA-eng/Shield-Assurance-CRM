import type { SupabaseClient } from '@supabase/supabase-js';
import type { OutreachSender } from '@crm/shared';
import { WorkspaceError } from './record-scope';
import { databaseError } from './workspace-api';
import { getOutreachSender, parseOutreachSender } from './marketing-profile';

export interface AgencyMember {
  user_id: string;
  email: string;
  role: 'owner' | 'admin' | 'agent';
  active: boolean;
  sender_profile: OutreachSender | null;
  gmail_ai_opt_in: boolean;
}

export function agencyEnabled(): boolean { return process.env.CRM_MULTI_AGENT_ENABLED === 'true'; }

export function teamInviteRedirect(): string | null {
  const configured = process.env.CRM_INVITE_REDIRECT_URI?.trim();
  const origin = process.env.CRM_WEB_ORIGIN?.trim();
  if (!configured && !origin) return null;
  try {
    let url = configured ? new URL(configured) : new URL('/auth/accept', origin);
    if (url.pathname !== '/auth/accept' || url.username || url.password || url.search || url.hash) return null;
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (local && origin) {
      const publicOrigin = new URL(origin);
      if (publicOrigin.protocol === 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(publicOrigin.hostname)
        && !publicOrigin.username && !publicOrigin.password) url = new URL('/auth/accept', publicOrigin);
    }
    if (url.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function gmailSetupIssues(): string[] {
  const issues: string[] = [];
  if (!agencyEnabled()) issues.push('Verify agent record access and assignment rules before enabling agency email workflows.');
  if (process.env.CRM_GMAIL_ENABLED !== 'true') issues.push('Agent Gmail sending is disabled until Google authorization is configured and tested.');
  const requiredSettings: Array<[string, string]> = [
    ['GOOGLE_CLIENT_ID', 'Google OAuth client ID'],
    ['GOOGLE_CLIENT_SECRET', 'Google OAuth client secret'],
    ['GMAIL_OAUTH_REDIRECT_URI', 'Gmail authorization callback URL'],
    ['GMAIL_TOKEN_KEYS', 'Gmail encryption keys'],
    ['GMAIL_TOKEN_KEY_VERSION', 'Gmail encryption key version'],
    ['GMAIL_PUBSUB_TOPIC', 'Gmail sync notification topic'],
    ['GMAIL_PUBSUB_AUDIENCE', 'Gmail sync notification audience'],
    ['GMAIL_PUBSUB_SERVICE_ACCOUNT', 'Gmail sync service account'],
  ];
  for (const [name, label] of requiredSettings) {
    if (!process.env[name]?.trim()) issues.push(`${label} is missing from deployment settings.`);
  }
  return issues;
}

export async function activeAgencyMember(db: SupabaseClient, userId: string): Promise<AgencyMember> {
  const { data, error } = await db.from('agency_members').select('user_id,email,role,active,sender_profile,gmail_ai_opt_in')
    .eq('user_id', userId).maybeSingle<AgencyMember>();
  if (error) throw databaseError(error);
  if (!data?.active) throw new WorkspaceError('Active agency membership is required. Ask the owner for access.', 403);
  return data;
}

export async function agentSender(db: SupabaseClient, userId: string): Promise<OutreachSender> {
  const member = await activeAgencyMember(db, userId);
  const agency = await getOutreachSender(db);
  const result = await db.auth.admin.getUserById(userId);
  if (result.error || !result.data.user) throw new WorkspaceError('Your account details could not be loaded. Retry.', 503);
  const accountName: unknown = result.data.user.user_metadata?.full_name;
  const name = typeof accountName === 'string' && accountName.trim() ? accountName.trim() : result.data.user.email?.trim();
  if (!name) throw new WorkspaceError('Add your name in My Account before drafting or sending.', 409);
  return member.sender_profile
    ? parseOutreachSender({ ...member.sender_profile, name, agency: agency.agency, approved_claims: agency.approved_claims })
    : { ...agency, name };
}
