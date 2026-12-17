import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { requireTeamPermission } from '../../../../lib/team-request-access';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';
import { validatePolicyCheckinSettings } from '../../../../lib/policy-checkin-settings';
import { CHECKIN_ACTIVE_POLICY_STATUSES, validPolicyCheckinTerm } from '../../../../lib/policy-checkin-schedule';
import type { SupabaseClient } from '@supabase/supabase-js';

interface ReviewPolicy {
  id: string; client_id: string | null; account_id: string | null; insured_name: string | null;
  policy_number: string | null; carrier: string | null; effective_date: string | null;
  renewal_date: string | null; expiration_date: string | null;
}

async function reviewPolicies(db: SupabaseClient) {
  const policies: ReviewPolicy[] = [];
  for (let offset = 0; ; offset += 500) {
    const result = await db.from('policies')
      .select('id,client_id,account_id,insured_name,policy_number,carrier,effective_date,renewal_date,expiration_date')
      .in('status', [...CHECKIN_ACTIVE_POLICY_STATUSES]).order('id').range(offset, offset + 499).returns<ReviewPolicy[]>();
    if (result.error) throw databaseError(result.error);
    policies.push(...result.data);
    if (result.data.length < 500) break;
  }
  const ids = [...new Set(policies.flatMap((policy) => {
    const id = policy.client_id ?? policy.account_id;
    return id ? [id] : [];
  }))];
  const accounts = new Map<string, { full_name: string; account_type: string | null }>();
  for (let start = 0; start < ids.length; start += 100) {
    const result = await db.from('clients').select('id,full_name,account_type').in('id', ids.slice(start, start + 100))
      .returns<Array<{ id: string; full_name: string; account_type: string | null }>>();
    if (result.error) throw databaseError(result.error);
    for (const account of result.data) accounts.set(account.id, account);
  }
  return policies.flatMap((policy) => {
    const accountId = policy.client_id ?? policy.account_id;
    const account = accountId ? accounts.get(accountId) : undefined;
    const issues: string[] = [];
    if (!account) issues.push('Link an account');
    else if (account.account_type !== 'personal' && account.account_type !== 'commercial') issues.push('Set account type');
    if (!validPolicyCheckinTerm(policy.effective_date, policy.renewal_date ?? policy.expiration_date)) issues.push('Correct policy dates');
    return issues.length ? [{ id: policy.id, account_id: account ? accountId : null,
      account_name: account?.full_name ?? policy.insured_name, policy_number: policy.policy_number,
      carrier: policy.carrier, issues }] : [];
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'automation.view');
    if (request.nextUrl.searchParams.get('review') === 'true') {
      requireTeamPermission(session.teamAccess, 'policies.view');
      requireTeamPermission(session.teamAccess, 'accounts.view');
      return NextResponse.json({ policies: await reviewPolicies(db) }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const result = await db.from('policy_checkin_settings').select('enabled,personal,commercial,revision').eq('id', 1).single();
    if (result.error) throw databaseError(result.error);
    const { revision, ...configuration } = result.data;
    if (!Number.isInteger(revision) || revision < 1) throw new Error('Saved check-in settings have an invalid revision.');
    return NextResponse.json({ revision, configuration: validatePolicyCheckinSettings(configuration) },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'settings/policy-checkins'); }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'automation.manage');
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => !['revision', 'configuration'].includes(key))
      || typeof body.revision !== 'number' || !Number.isInteger(body.revision) || body.revision < 1 || body.revision > 2147483647) {
      throw new WorkspaceError('Choose a valid settings revision.', 400);
    }
    let configuration;
    try { configuration = validatePolicyCheckinSettings(body.configuration); }
    catch (error) { throw new WorkspaceError(error instanceof Error ? error.message : 'Choose valid check-in settings.', 400); }
    const result = await db.rpc('save_policy_checkin_settings', {
      p_actor: session.user.id, p_revision: body.revision, p_enabled: configuration.enabled,
      p_personal: configuration.personal, p_commercial: configuration.commercial,
    });
    if (result.error) throw databaseError(result.error);
    if (result.data !== body.revision + 1) throw new Error('The saved check-in revision could not be verified.');
    return NextResponse.json({ revision: result.data }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'settings/policy-checkins'); }
}
