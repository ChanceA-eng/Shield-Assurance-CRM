import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { applyLeadDecisions, leadOpportunities } from '../../../../lib/lead-opportunities';
import { groupLeadOpportunities } from '../../../../lib/lead-opportunity-groups';
import { leadOpportunityBook, leadOpportunityDecisions } from '../../../../lib/lead-opportunity-book';
import { isAssignedTo, parseOwnerScope } from '../../../../lib/record-owners';
import { staffRecordScope } from '../../../../lib/staff-records';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { workspaceApiError } from '../../../../lib/workspace-api';
import { hasTeamPermission } from '../../../../lib/team-request-access';
import { sharedOpportunityBook } from '../../../../lib/shared-opportunity-book';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const scope = staffRecordScope(session.teamAccess, 'leads');
  if (!scope) return NextResponse.json({ message: 'Lead access is required.' }, { status: 403 });
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  const page = Number(request.nextUrl.searchParams.get('page') ?? 0);
  const search = (request.nextUrl.searchParams.get('q') ?? '').trim();
  const owner = parseOwnerScope(request.nextUrl.searchParams.get('owner'));
  const audience = request.nextUrl.searchParams.get('audience') ?? 'all';
  const includeClosed = request.nextUrl.searchParams.get('include_closed') ?? 'false';
  if (!Number.isSafeInteger(page) || page < 0 || page > Math.floor(Number.MAX_SAFE_INTEGER / 25) - 1 || search.length > 100 || !owner
    || !['all', 'leads', 'prospects'].includes(audience) || !['true', 'false'].includes(includeClosed)) {
    return NextResponse.json({ message: 'Choose a valid search, owner and page.' }, { status: 400 });
  }
  try {
    const book = await leadOpportunityBook(db, session.user.id, session.teamAccess, scope, owner, search, audience);
    const decisions = await leadOpportunityDecisions(db, book.leads.map((lead) => lead.id));
    const shared = await sharedOpportunityBook(db, session.user.id, session.teamAccess,
      [...book.visibleAccounts.keys()]);
    const canEditAgency = hasTeamPermission(session.teamAccess, 'leads.edit');
    const canEditAssigned = hasTeamPermission(session.teamAccess, 'leads.edit', 'assigned');
    const editable = new Set(book.leads.filter((lead) => canEditAgency || canEditAssigned && isAssignedTo(lead, session.user.id)).map((lead) => lead.id));
    const leadsById = new Map(book.leads.map((lead) => [lead.id, lead]));
    const items = applyLeadDecisions(leadOpportunities(book.leads, book.assets), decisions.decisions, includeClosed === 'true', shared.items)
      .map((item) => {
        const accountId = leadsById.get(item.lead_id)?.account_id;
        return { ...item, can_edit_decisions: editable.has(item.lead_id),
          accessible_account: accountId && book.visibleAccounts.has(accountId)
            ? { id: accountId, name: book.visibleAccounts.get(accountId) ?? null } : null };
      });
    const groups = groupLeadOpportunities(items);
    return NextResponse.json({ items: groups.slice(page * 25, page * 25 + 25).flat(), page, total: items.length, total_groups: groups.length,
      linked_account_assets_limited: book.linkedAccountAssetsLimited, decision_warning: decisions.warning, shared_warning: shared.warning,
      can_edit_decisions: hasTeamPermission(session.teamAccess, 'leads.edit', 'assigned') },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) {
    return workspaceApiError(failure, 'leads/opportunities');
  }
}
