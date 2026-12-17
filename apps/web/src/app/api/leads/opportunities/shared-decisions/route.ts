import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { retentionWriteScope } from '../../../../../lib/retention-access';
import { sharedOpportunityBook } from '../../../../../lib/shared-opportunity-book';
import { staffRecordScope } from '../../../../../lib/staff-records';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { hasTeamPermission } from '../../../../../lib/team-request-access';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../../lib/workspace-validation';

function validRevision(value: unknown): value is number | null {
  return value === null || typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    assertSameOriginJson(request);
    const body = await workspaceBody(request);
    if (!isUuid(body.lead_id) || !isUuid(body.account_id)
      || !['requested_coverage', 'personal_auto', 'property', 'commercial_auto', 'equipment', 'workers_comp'].includes(String(body.lead_type))
      || typeof body.lead_evidence !== 'string' || !/^[a-f0-9]{64}$/.test(body.lead_evidence)
      || typeof body.account_evidence !== 'string' || !/^[a-f0-9]{64}$/.test(body.account_evidence)
      || !validRevision(body.revision) || !validRevision(body.lead_revision) || !validRevision(body.account_revision)
      || typeof body.disposition !== 'string' || !['reviewed', 'qualified', 'outside_coverage', 'not_suitable', 'follow_up'].includes(body.disposition)
      || typeof body.notes !== 'string' || body.notes.length > 2000) {
      throw new WorkspaceError('Enter a valid shared decision and version.', 400);
    }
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
    const item = book.items.find((candidate) => candidate.match.leadId === body.lead_id && candidate.match.leadType === body.lead_type);
    if (!item || !item.canEdit) throw new WorkspaceError('Linked opportunity not found or not assigned to you.', 404);
    if (item.match.leadEvidence !== body.lead_evidence || item.match.accountEvidence !== body.account_evidence
      || item.leadRevision !== body.lead_revision || item.accountRevision !== body.account_revision || item.revision !== body.revision) {
      throw new WorkspaceError('The linked opportunity changed. Refresh before saving.', 409);
    }
    const result = await db.rpc('save_shared_opportunity_decision', {
      p_lead_id: body.lead_id, p_account_id: body.account_id, p_actor: session.user.id,
      p_lead_scope: scope, p_account_scope: accountScope, p_lead_type: item.match.leadType,
      p_account_type: item.match.accountType, p_lead_evidence: item.match.leadEvidence,
      p_account_evidence: item.match.accountEvidence, p_lead_revision: item.leadRevision,
      p_account_revision: item.accountRevision, p_revision: item.revision,
      p_disposition: body.disposition, p_notes: body.notes.trim(),
    });
    if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(result.error?.code ?? '')) {
      throw new WorkspaceError('Shared decisions are unavailable. Apply the shared opportunity decisions migration.', 503);
    }
    if (result.error?.code === '23505') throw new WorkspaceError('The linked decision changed. Refresh before saving.', 409);
    if (result.error) throw databaseError(result.error);
    if (!isRecord(result.data) || typeof result.data.revision !== 'number' || !validRevision(result.data.revision)) {
      throw new WorkspaceError('The decision was saved, but its version could not be verified. Refresh before retrying.', 503);
    }
    let verified: Awaited<ReturnType<typeof sharedOpportunityBook>>;
    try {
      verified = await sharedOpportunityBook(db, session.user.id, session.teamAccess, [body.account_id]);
    } catch (error) {
      console.error('[leads/shared-opportunity-decision/verify]', error);
      throw new WorkspaceError('The decision was saved, but verification failed. Refresh before retrying.', 503);
    }
    if (verified.warning) throw new WorkspaceError('The decision was saved, but verification failed. Refresh before retrying.', 503);
    const current = verified.items.find((candidate) => candidate.match.leadId === body.lead_id && candidate.match.leadType === body.lead_type);
    if (!current?.decision || current.decision.revision !== result.data.revision) {
      throw new WorkspaceError('The decision was saved, but the opportunity changed. Refresh before retrying.', 409);
    }
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) {
    return workspaceApiError(failure, 'leads/shared-opportunity-decision');
  }
}
