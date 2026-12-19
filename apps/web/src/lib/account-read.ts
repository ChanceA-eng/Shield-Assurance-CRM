import type { SupabaseClient, User } from '@supabase/supabase-js';
import { accountMembership } from './agency-access';
import { agencyEnabled } from './agency-membership';
import { WorkspaceError } from './record-scope';
import { signatureFormatting } from './email-formatting';
import { hasTeamPermission, type RequestAccess } from './team-request-access';
import type { AccountData } from './account-data';
import type { EmailChange } from './account-security';
import { readEmailBranding } from './email-branding';

export async function readAccountData(db: SupabaseClient, user: User, teamAccess: RequestAccess | undefined): Promise<AccountData> {
  const member = await accountMembership(db, user.id);
  const changes = await db.from('account_email_changes').select('id,user_id,old_email,new_email,status,expires_at,created_at')
    .eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle<EmailChange>();
  if (changes.error) throw new WorkspaceError('Your email change status could not load. Retry.', 503);
  const metadata = user.user_metadata ?? {};
  return {
    email: user.email ?? '',
    full_name: typeof metadata.full_name === 'string' ? metadata.full_name : '',
    contact_phone: typeof metadata.contact_phone === 'string' ? metadata.contact_phone : '',
    signature: typeof metadata.signature === 'string' ? metadata.signature : '',
    role: member?.active ? member.role : null,
    active: member?.active ?? false,
    email_verified: Boolean(user.email_confirmed_at),
    can_change_email: Boolean(member?.active && hasTeamPermission(teamAccess, 'team.manage')),
    can_configure_sender: Boolean(member?.active && agencyEnabled()
      && (hasTeamPermission(teamAccess, 'messages.send', 'assigned') || hasTeamPermission(teamAccess, 'agency.manage'))),
    email_change: changes.data,
    ...await signatureFormatting(db, user.id),
    emailBrand: await readEmailBranding(db, user.id),
  };
}
