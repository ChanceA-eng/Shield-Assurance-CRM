import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';
import { retentionWriteScope } from '../../../../lib/retention-access';
import { mineFilter } from '../../../../lib/record-owners';
import { isUuid } from '../../../../lib/workspace-validation';
import { isRenewalCalendarDate } from '../../../../lib/renewal-review';

function text(value: unknown, label: string, maximum: number, required = false): string {
  if (typeof value !== 'string' || value.length > maximum || (required && !value.trim())) {
    throw new WorkspaceError(`Enter ${label} (${maximum} characters maximum).`, 400);
  }
  return value.trim();
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    assertSameOriginJson(request);
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
    const scope = await retentionWriteScope(db, session.user.id, session.teamAccess);
    if (!scope) throw new WorkspaceError('Policy editing access is required.', 403);
    const body = await workspaceBody(request);
    if (!isUuid(body.policy_id) || !isUuid(body.account_id) || !isRenewalCalendarDate(body.renewal_term)
      || !isRenewalCalendarDate(body.effective_date) || !isRenewalCalendarDate(body.expiration_date)
      || body.expiration_date <= body.effective_date || typeof body.premium !== 'number'
      || !Number.isFinite(body.premium) || body.premium < 0 || body.premium > 999999999999.99
      || Math.abs(body.premium * 100 - Math.round(body.premium * 100)) > 1e-6
      || (body.revision !== null && (typeof body.revision !== 'number' || !Number.isInteger(body.revision) || body.revision < 1))) {
      throw new WorkspaceError('Enter a valid policy, term, dates, premium and offer version.', 400);
    }
    const carrier = text(body.carrier, 'a carrier', 160, true);
    const source = text(body.source_reference, 'the offer source', 500, true);
    const limits = text(body.limits, 'limits', 4000);
    const deductibles = text(body.deductibles, 'deductibles', 4000);
    let accountQuery = db.from('clients').select('id').eq('id', body.account_id);
    if (scope === 'assigned') accountQuery = accountQuery.or(mineFilter(session.user.id));
    const account = await accountQuery.maybeSingle();
    if (account.error) throw databaseError(account.error);
    if (!account.data) throw new WorkspaceError('Account not found or not assigned to you.', 404);
    const policy = await db.from('policies').select('id,client_id,account_id,renewal_date,expiration_date')
      .eq('id', body.policy_id).eq('client_id', body.account_id).maybeSingle();
    if (policy.error) throw databaseError(policy.error);
    if (!policy.data || (policy.data.account_id && policy.data.account_id !== body.account_id)
      || (policy.data.renewal_date ?? policy.data.expiration_date) !== body.renewal_term) {
      throw new WorkspaceError('The policy term changed. Refresh before saving.', 409);
    }
    const values = { carrier, source_reference: source, limits, deductibles, premium: body.premium,
      effective_date: body.effective_date, expiration_date: body.expiration_date, updated_by: session.user.id };
    const query = body.revision === null
      ? db.from('retention_renewal_offers').insert({ ...values, account_id: body.account_id, policy_id: body.policy_id, renewal_term: body.renewal_term })
      : db.from('retention_renewal_offers').update(values).eq('account_id', body.account_id).eq('policy_id', body.policy_id)
        .eq('renewal_term', body.renewal_term).eq('revision', body.revision);
    const result = await query.select('id,revision').maybeSingle();
    if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
      throw new WorkspaceError('Renewal offers are not installed. Apply migration 20261211140000_retention_center.', 503);
    }
    if (result.error) throw databaseError(result.error);
    if (!result.data) throw new WorkspaceError('The offer changed. Refresh and try again.', 409);
    return NextResponse.json(result.data);
  } catch (error) {
    return workspaceApiError(error, 'retention/offers');
  }
}
