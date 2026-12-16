import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { databaseError, workspaceApiError } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';
import { staffRecordScope } from '../../../../lib/staff-records';
import { mineFilter } from '../../../../lib/record-owners';
import { isRecord, isUuid } from '../../../../lib/workspace-validation';

function details(value: unknown): { limits: string | null; deductibles: string | null; confirmed_on: string | null; reference: string | null } | null {
  if (!isRecord(value) || value.attested !== true) return null;
  const reviewed = isRecord(value.reviewed_details) ? value.reviewed_details : {};
  const text = (input: unknown) => typeof input === 'string' && input.trim() ? input : null;
  return { limits: text(reviewed.coverage_limits), deductibles: text(reviewed.deductibles),
    confirmed_on: text(value.confirmed_on), reference: text(value.reference) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const scope = staffRecordScope(session.teamAccess, 'policies');
    if (!scope) throw new WorkspaceError('Account and policy access is required.', 403);
    const accountId = request.nextUrl.searchParams.get('account_id');
    const policyId = request.nextUrl.searchParams.get('policy_id');
    const nextId = request.nextUrl.searchParams.get('next_policy_id');
    if (!isUuid(accountId) || !isUuid(policyId) || (nextId !== null && !isUuid(nextId))) {
      throw new WorkspaceError('Choose valid account and policy terms.', 400);
    }
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
    let account = db.from('clients').select('id').eq('id', accountId);
    if (scope === 'assigned') account = account.or(mineFilter(session.user.id));
    const found = await account.maybeSingle();
    if (found.error) throw databaseError(found.error);
    if (!found.data) throw new WorkspaceError('Account not found or not assigned to you.', 404);
    const current = await db.from('policies').select('id,account_id').eq('id', policyId).eq('client_id', accountId).maybeSingle();
    if (current.error) throw databaseError(current.error);
    if (!current.data || (current.data.account_id && current.data.account_id !== accountId)) throw new WorkspaceError('Policy not found on this account.', 404);
    if (nextId) {
      const next = await db.from('policies').select('id,status,account_id').eq('id', nextId).eq('client_id', accountId).eq('prior_policy_id', policyId).maybeSingle();
      if (next.error) throw databaseError(next.error);
      if (!next.data || (next.data.account_id && next.data.account_id !== accountId)
        || !['active', 'issued', 'bound', 'in_force', 'inforce'].includes(String(next.data.status).toLowerCase())) {
        throw new WorkspaceError('The issued next policy changed. Refresh and retry.', 409);
      }
    }
    const result = await db.from('policy_confirmation_evidence').select('policy_id,confirmation,recorded_at')
      .in('policy_id', nextId ? [policyId, nextId] : [policyId]);
    if (result.error) throw databaseError(result.error);
    const records = result.data ?? [];
    return NextResponse.json({ current: details(records.find((item) => item.policy_id === policyId)?.confirmation),
      next: nextId ? details(records.find((item) => item.policy_id === nextId)?.confirmation) : null },
    { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'retention/comparison');
  }
}
