import SectionLayout from '../../components/crm/SectionLayout';
import AccountWorkspace, { type AccountTab } from '../../components/crm/AccountWorkspace';
import { agencyEnabled } from '../../lib/agency-membership';
import { headers } from 'next/headers';
import { readStaffWorkspace, STAFF_WORKSPACE_HEADER } from '../../lib/staff-workspace';
import { createSupabaseServerAuthClient } from '../../lib/supabase-auth-server';
import { getSupabaseServerClient } from '../../lib/supabase-server';
import { readTeamRequestAccess } from '../../lib/team-request-access';
import { readAccountData } from '../../lib/account-read';
import type { AccountData } from '../../lib/account-data';

export const dynamic = 'force-dynamic';

async function initialAccount(): Promise<AccountData | null> {
  try {
    const auth = await createSupabaseServerAuthClient();
    const { data: { user }, error } = await auth.auth.getUser();
    const db = getSupabaseServerClient();
    if (error || !user || !db) return null;
    return await readAccountData(db, user, await readTeamRequestAccess(auth, user.id));
  } catch (failure) {
    console.error('[account/initial]', failure);
    return null;
  }
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ tab?: string; member?: string; mfa?: string }> }): Promise<JSX.Element> {
  const { tab: requested, member, mfa } = await searchParams;
  const personalOnly = readStaffWorkspace((await headers()).get(STAFF_WORKSPACE_HEADER)) !== 'full';
  const tab: AccountTab = requested === 'signature' || requested === 'integrations' || requested === 'documents' ? requested : 'profile';
  const mailboxMode = agencyEnabled() ? 'shared' : process.env.CRM_GMAIL_ENABLED === 'true' ? 'send_only' : 'disabled';
  return <SectionLayout title="My Account">
    <AccountWorkspace initialTab={tab} initialSecurity={requested === 'security'} mfaRequired={mfa === 'required'} initialDocumentMember={member} mailboxMode={mailboxMode} personalOnly={personalOnly} initialAccount={await initialAccount()} />
  </SectionLayout>;
}
