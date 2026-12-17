import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { retentionOpportunities, applyRetentionDecisions, openRetentionSuggestions, reprioritizeRetentionOpportunity, RETENTION_SUGGESTION_TYPES } from '../../../lib/retention-opportunities';
import { compareOpportunityPriority } from '../../../lib/opportunity-priority';
import { retentionBook, retentionDecisions } from '../../../lib/retention-book';
import { staffRecordScope } from '../../../lib/staff-records';
import { workspaceApiError } from '../../../lib/workspace-api';
import { hasTeamPermission } from '../../../lib/team-request-access';
import { retentionWriteScope } from '../../../lib/retention-access';
import { retentionExposures } from '../../../lib/retention-exposures';
import { sharedOpportunityBook } from '../../../lib/shared-opportunity-book';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const scope = staffRecordScope(session.teamAccess, 'policies');
  if (!scope) return NextResponse.json({ message: 'Account and policy access is required to review retention opportunities.' }, { status: 403 });
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  const page = Number(request.nextUrl.searchParams.get('page') ?? 0);
  const search = (request.nextUrl.searchParams.get('q') ?? '').trim();
  const type = request.nextUrl.searchParams.get('type') ?? 'all';
  const includeClosed = request.nextUrl.searchParams.get('include_closed') ?? 'false';
  if (!Number.isSafeInteger(page) || page < 0 || page > Math.floor(Number.MAX_SAFE_INTEGER / 25) - 1 || search.length > 100
    || (type !== 'all' && !RETENTION_SUGGESTION_TYPES.some((item) => item === type)) || !['true', 'false'].includes(includeClosed)) {
    return NextResponse.json({ message: 'Choose a valid search, opportunity type and page.' }, { status: 400 });
  }
  try {
    const { accounts, policies, assets } = await retentionBook(db, scope, session.user.id, search);
    const { decisions, warning } = await retentionDecisions(db, accounts.map((account) => account.id));
    const shared = await sharedOpportunityBook(db, session.user.id, session.teamAccess, accounts.map((account) => account.id));
    const now = new Date();
    const research = await retentionExposures(db, accounts.map((account) => account.id), hasTeamPermission(session.teamAccess, 'leads.prospect'), now);
    const opportunities = applyRetentionDecisions(retentionOpportunities(accounts, policies, now, assets, research.exposures), decisions, shared.items).map((item) => reprioritizeRetentionOpportunity({
      ...item, suggestions: includeClosed === 'true'
        ? item.suggestions.filter((suggestion) => type === 'all' || suggestion.type === type)
        : openRetentionSuggestions(item.suggestions.filter((suggestion) => type === 'all' || suggestion.type === type)),
    })).filter((item) => item.suggestions.length > 0)
      .sort((a, b) => compareOpportunityPriority(a.priority, b.priority)
        || a.account_name.localeCompare(b.account_name) || a.account_id.localeCompare(b.account_id));
    const access = session.teamAccess;
    const canEdit = !!(await retentionWriteScope(db, session.user.id, access));
    return NextResponse.json({ items: opportunities.slice(page * 25, page * 25 + 25), total: opportunities.length, page,
      viewer_id: session.user.id, decision_warning: warning, shared_warning: shared.warning, exposure_warning: research.warning, can_edit_decisions: canEdit,
      can_assign_review: canEdit && hasTeamPermission(access, 'accounts.assign') },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'retention/get');
  }
}
