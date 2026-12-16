import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';
import { hasTeamPermission } from '../../../../lib/team-request-access';
import { retentionWriteScope } from '../../../../lib/retention-access';
import { isUuid } from '../../../../lib/workspace-validation';
import { retentionBook } from '../../../../lib/retention-book';
import { retentionOpportunities } from '../../../../lib/retention-opportunities';
import { retentionExposures } from '../../../../lib/retention-exposures';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    assertSameOriginJson(request);
    const access = session.teamAccess;
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
    const scope = await retentionWriteScope(db, session.user.id, access);
    if (!scope) throw new WorkspaceError('Policy editing access is required.', 403);
    const body = await workspaceBody(request);
    if (!isUuid(body.account_id) || typeof body.suggestion_type !== 'string'
      || typeof body.evidence_key !== 'string' || !/^[a-f0-9]{64}$/.test(body.evidence_key)
      || typeof body.disposition !== 'string' || !['reviewed', 'qualified', 'outside_coverage', 'not_suitable', 'follow_up'].includes(body.disposition)
      || typeof body.notes !== 'string' || body.notes.length > 2000
      || (body.assigned_to !== undefined && !isUuid(body.assigned_to))
      || (body.revision !== null && (typeof body.revision !== 'number' || !Number.isInteger(body.revision) || body.revision < 1))) {
      throw new WorkspaceError('Enter a valid opportunity decision and version.', 400);
    }
    const book = await retentionBook(db, scope, session.user.id, '', body.account_id);
    if (!book.accounts.length) throw new WorkspaceError('Account not found or not assigned to you.', 404);
    const assignee = typeof body.assigned_to === 'string' ? body.assigned_to : session.user.id;
    if (assignee !== session.user.id) {
      if (!hasTeamPermission(access, 'accounts.assign')) throw new WorkspaceError('Account assignment permission is required to assign another owner.', 403);
      const member = await db.from('agency_members').select('user_id').eq('user_id', assignee).eq('active', true).maybeSingle();
      if (member.error) throw databaseError(member.error);
      if (!member.data) throw new WorkspaceError('Choose an active agency member.', 400);
    }
    const now = new Date();
    const research = await retentionExposures(db, [body.account_id], hasTeamPermission(access, 'leads.prospect'), now);
    if (research.warning && ['cyber', 'professional_liability'].includes(body.suggestion_type)) {
      throw new WorkspaceError(research.warning, 503);
    }
    const suggestion = retentionOpportunities(book.accounts, book.policies, now, book.assets, research.exposures)[0]?.suggestions
      .find((item) => item.type === body.suggestion_type);
    if (!suggestion || suggestion.evidence_key !== body.evidence_key) {
      throw new WorkspaceError('This opportunity changed. Refresh before saving.', 409);
    }
    const values = { evidence_key: suggestion.evidence_key, disposition: body.disposition, notes: body.notes.trim(),
      assigned_to: assignee, updated_by: session.user.id };
    const query = body.revision === null
      ? db.from('retention_opportunity_decisions').insert({ ...values, account_id: body.account_id, suggestion_type: suggestion.type })
      : db.from('retention_opportunity_decisions').update(values).eq('account_id', body.account_id)
        .eq('suggestion_type', suggestion.type).eq('revision', body.revision);
    const result = await query.select('id,revision').maybeSingle();
    if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
      throw new WorkspaceError('Opportunity decisions are not installed. Apply migration 20261211140000_retention_center.', 503);
    }
    if (result.error) throw databaseError(result.error);
    if (!result.data) throw new WorkspaceError('This opportunity changed. Refresh and retry.', 409);
    return NextResponse.json(result.data);
  } catch (error) {
    return workspaceApiError(error, 'retention/decisions');
  }
}
