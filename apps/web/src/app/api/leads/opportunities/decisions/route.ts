import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { leadOpportunityBook } from '../../../../../lib/lead-opportunity-book';
import { leadOpportunities } from '../../../../../lib/lead-opportunities';
import { ACTIVE_LEAD_STATUSES } from '../../../../../lib/lead-pipeline';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { staffRecordScope } from '../../../../../lib/staff-records';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { hasTeamPermission } from '../../../../../lib/team-request-access';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { isUuid } from '../../../../../lib/workspace-validation';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    assertSameOriginJson(request);
    const readScope = staffRecordScope(session.teamAccess, 'leads');
    if (!readScope || !hasTeamPermission(session.teamAccess, 'leads.edit', 'assigned')) {
      throw new WorkspaceError('Lead viewing and editing access are required.', 403);
    }
    const editScope = hasTeamPermission(session.teamAccess, 'leads.edit') ? 'agency' : 'assigned';
    const scope = readScope === 'assigned' || editScope === 'assigned' ? 'assigned' : 'agency';
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
    const body = await workspaceBody(request);
    if (!isUuid(body.lead_id) || typeof body.suggestion_type !== 'string'
      || typeof body.evidence_key !== 'string' || !/^[a-f0-9]{64}$/.test(body.evidence_key)
      || typeof body.disposition !== 'string' || !['reviewed', 'qualified', 'outside_coverage', 'not_suitable', 'follow_up'].includes(body.disposition)
      || typeof body.notes !== 'string' || body.notes.length > 2000
      || (body.revision !== null && (typeof body.revision !== 'number' || !Number.isSafeInteger(body.revision) || body.revision < 1))) {
      throw new WorkspaceError('Enter a valid opportunity decision and version.', 400);
    }
    const book = await leadOpportunityBook(db, session.user.id, session.teamAccess, scope, 'all', '', 'all', body.lead_id);
    if (!book.leads.length) throw new WorkspaceError('Lead not found or not assigned to you.', 404);
    const suggestion = leadOpportunities(book.leads, book.assets)[0]?.suggestions.find((item) => item.type === body.suggestion_type);
    if (!suggestion || suggestion.evidence_key !== body.evidence_key) {
      throw new WorkspaceError('This opportunity changed. Refresh before saving.', 409);
    }
    const lead = book.leads[0];
    const assets = book.assets.map((asset) => {
      if (!asset.id) throw new WorkspaceError('Lead evidence could not be verified. Refresh and retry.', 503);
      return { id: asset.id, asset_type: asset.asset_type };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const accountScope = staffRecordScope(session.teamAccess, 'accounts');
    const result = await db.rpc('save_lead_opportunity_decision', {
      p_lead_id: body.lead_id, p_actor: session.user.id, p_lead_scope: scope, p_account_scope: accountScope ?? 'none',
      p_active_statuses: [...ACTIVE_LEAD_STATUSES],
      p_lead_snapshot: { account_id: lead.account_id, primary_coverage: lead.primary_coverage,
        line_of_business: lead.line_of_business, form_payload: lead.form_payload },
      p_account_visible: !!lead.account_id && !book.linkedAccountAssetsLimited,
      p_assets: assets, p_suggestion_type: suggestion.type, p_evidence_key: suggestion.evidence_key,
      p_disposition: body.disposition, p_notes: body.notes.trim(), p_revision: body.revision,
    });
    if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(result.error?.code ?? '')) {
      throw new WorkspaceError('Lead decisions are unavailable. Apply the lead opportunity decisions migration.', 503);
    }
    if (result.error?.code === '23505') throw new WorkspaceError('This opportunity was reviewed elsewhere. Refresh and retry.', 409);
    if (result.error) throw databaseError(result.error);
    if (!result.data) throw new WorkspaceError('This opportunity changed. Refresh and retry.', 409);
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) {
    return workspaceApiError(failure, 'leads/opportunity-decision');
  }
}
