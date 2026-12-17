import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../../lib/api-auth';
import { WorkspaceError } from '../../../../../../lib/record-scope';
import { retentionWriteScope } from '../../../../../../lib/retention-access';
import { sharedOpportunityBook } from '../../../../../../lib/shared-opportunity-book';
import { staffRecordScope } from '../../../../../../lib/staff-records';
import { getSupabaseServerClient } from '../../../../../../lib/supabase-server';
import { hasTeamPermission } from '../../../../../../lib/team-request-access';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../../../lib/workspace-validation';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    assertSameOriginJson(request);
    const body = await workspaceBody(request);
    if (!isUuid(body.account_id) || typeof body.account_type !== 'string'
      || !Array.isArray(body.entries) || !body.entries.length || !body.entries.every(isRecord)
      || typeof body.disposition !== 'string' || !['reviewed', 'qualified', 'outside_coverage', 'not_suitable', 'follow_up'].includes(body.disposition)
      || typeof body.notes !== 'string' || body.notes.length > 2000) {
      throw new WorkspaceError('Enter valid linked decisions.', 400);
    }
    const submitted = body.entries;
    const readScope = staffRecordScope(session.teamAccess, 'leads');
    if (!readScope || !hasTeamPermission(session.teamAccess, 'leads.edit', 'assigned')) {
      throw new WorkspaceError('Lead viewing and editing access are required.', 403);
    }
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
    const accountScope = await retentionWriteScope(db, session.user.id, session.teamAccess);
    if (!accountScope) throw new WorkspaceError('Account and policy editing access are required.', 403);
    const scope = readScope === 'assigned' || !hasTeamPermission(session.teamAccess, 'leads.edit') ? 'assigned' : 'agency';
    const book = await sharedOpportunityBook(db, session.user.id, session.teamAccess, [body.account_id]);
    if (book.warning) throw new WorkspaceError(book.warning, 503);
    const candidates = book.items.filter((item) => item.match.accountId === body.account_id && item.match.accountType === body.account_type);
    if (!candidates.length || candidates.some((item) => !item.canEdit)) {
      throw new WorkspaceError('Linked opportunities were not found or are not assigned to you.', 404);
    }
    if (candidates.length !== submitted.length || new Set(submitted.map((entry) => entry.lead_id)).size !== submitted.length
      || candidates.some((item) => !submitted.some((entry) => entry.lead_id === item.match.leadId
        && entry.lead_type === item.match.leadType && entry.lead_evidence === item.match.leadEvidence
        && entry.account_evidence === item.match.accountEvidence && entry.lead_revision === item.leadRevision
        && entry.account_revision === item.accountRevision && entry.revision === item.revision))) {
      throw new WorkspaceError('The linked opportunities changed. Refresh before saving.', 409);
    }
    const entries = candidates.map((item) => ({ lead_id: item.match.leadId, lead_type: item.match.leadType,
      account_type: item.match.accountType, lead_evidence: item.match.leadEvidence, account_evidence: item.match.accountEvidence,
      lead_revision: item.leadRevision, account_revision: item.accountRevision, revision: item.revision }));
    const result = await db.rpc('save_shared_opportunity_decision_batch', {
      p_account_id: body.account_id, p_actor: session.user.id, p_lead_scope: scope, p_account_scope: accountScope,
      p_entries: entries, p_disposition: body.disposition, p_notes: body.notes.trim(),
    });
    if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(result.error?.code ?? '')) {
      throw new WorkspaceError('Shared decisions are unavailable. Apply the shared opportunity decisions migration.', 503);
    }
    if (result.error?.code === '23505') throw new WorkspaceError('The linked decisions changed. Refresh before saving.', 409);
    if (result.error) throw databaseError(result.error);
    if (!Array.isArray(result.data) || result.data.length !== candidates.length
      || !result.data.every((item: unknown) => isRecord(item) && isUuid(item.lead_id)
        && typeof item.revision === 'number' && Number.isSafeInteger(item.revision) && item.revision > 0)) {
      throw new WorkspaceError('The decisions were saved, but their versions could not be verified. Refresh before retrying.', 503);
    }
    let verified: Awaited<ReturnType<typeof sharedOpportunityBook>>;
    try {
      verified = await sharedOpportunityBook(db, session.user.id, session.teamAccess, [body.account_id]);
    } catch (error) {
      console.error('[leads/shared-opportunity-decision/verify]', error);
      throw new WorkspaceError('The decisions were saved, but verification failed. Refresh before retrying.', 503);
    }
    if (verified.warning) throw new WorkspaceError('The decisions were saved, but verification failed. Refresh before retrying.', 503);
    if (result.data.some((saved: { lead_id: string; revision: number }) => !verified.items.some((item) =>
      item.match.accountId === body.account_id && item.match.accountType === body.account_type
      && item.match.leadId === saved.lead_id && item.decision?.revision === saved.revision))) {
      throw new WorkspaceError('The decisions were saved, but the opportunities changed. Refresh before retrying.', 409);
    }
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) {
    return workspaceApiError(failure, 'leads/shared-opportunity-decision-batch');
  }
}
