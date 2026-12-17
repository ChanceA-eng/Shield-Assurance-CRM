import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { ACTIVE_LEAD_STATUSES, isProspectSource } from '../../../../lib/lead-pipeline';
import { estimateLeadPlanningPremium, type PlanningLead, type PlanningEstimateReason } from '../../../../lib/lead-premium-planning';
import { summarizeRecordedLeadPremiums } from '../../../../lib/lead-premium-summary';
import { mineFilter, parseOwnerScope } from '../../../../lib/record-owners';
import { staffRecordScope } from '../../../../lib/staff-records';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { databaseError, workspaceApiError } from '../../../../lib/workspace-api';

type EstimateLead = PlanningLead & { id: string; source: string | null };

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const scope = staffRecordScope(session.teamAccess, 'leads');
  if (!scope) return NextResponse.json({ message: 'Lead access is required.' }, { status: 403 });
  const owner = parseOwnerScope(request.nextUrl.searchParams.get('owner'));
  const audience = request.nextUrl.searchParams.get('audience') ?? 'all';
  const status = request.nextUrl.searchParams.get('status') ?? 'active';
  if (!owner || !['all', 'leads', 'prospects'].includes(audience)
    || !['active', 'won', 'lost', 'inactive', 'archived'].includes(status)) {
    return NextResponse.json({ message: 'Choose a valid owner, status and lead filter.' }, { status: 400 });
  }
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const estimates: Array<{ id: string; amount: number | null; inferred: boolean; issue?: PlanningEstimateReason }> = [];
    for (let offset = 0; ; offset += 500) {
      let query = db.from('leads').select('id,source,state,line_of_business,primary_coverage,industry,business,est_employees,est_revenue,bundles,form_payload')
        .order('id').range(offset, offset + 499);
      if (scope === 'assigned' || owner === 'mine') query = query.or(mineFilter(session.user.id));
      if (owner === 'unassigned') query = query.is('agent_user_id', null);
      if (status === 'archived') query = query.not('archived_at', 'is', null);
      else {
        query = query.is('archived_at', null);
        query = status === 'active' ? query.in('status', [...ACTIVE_LEAD_STATUSES]) : query.eq('status', status);
      }
      const result = await query.returns<EstimateLead[]>();
      if (result.error) throw databaseError(result.error);
      for (const lead of result.data) {
        const prospect = isProspectSource(lead.source);
        if (audience !== 'all' && (audience === 'prospects') !== prospect) continue;
        const estimate = estimateLeadPlanningPremium(lead);
        estimates.push(estimate.status === 'ready'
          ? { id: lead.id, amount: estimate.annual_premium, inferred: estimate.inferred, ...(estimate.issue ? { issue: estimate.issue } : {}) }
          : { id: lead.id, amount: null, inferred: false, issue: estimate.reason });
      }
      if (result.data.length < 500) break;
    }
    const summary = summarizeRecordedLeadPremiums(estimates.map((item) => ({ estimated_premium: item.amount })));
    const available = estimates.filter((item) => item.amount !== null);
    const partialTotal = available.length
      ? summarizeRecordedLeadPremiums(available.map((item) => ({ estimated_premium: item.amount }))).total : null;
    return NextResponse.json({ count: estimates.length, ...summary, partial_total: partialTotal, estimates },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) {
    return workspaceApiError(failure, 'leads/planning-estimates');
  }
}
