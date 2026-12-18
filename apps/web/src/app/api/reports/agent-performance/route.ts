import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { requireAgencyReportsAccess } from '../../../../lib/agency-access';
import { agencyInputToIso, addAgencyDays, agencyDateTimeInput } from '../../../../lib/agency-time';
import { getAgencyTimeZone } from '../../../../lib/automation-settings';
import { agentPerformance, type PerformanceCredit, type PerformanceMember, type PerformancePolicy, type PerformanceTask } from '../../../../lib/agent-performance';
import { getReportDateRange, isReportRangeKey } from '../../../../lib/reporting-range';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { hasTeamPermission } from '../../../../lib/team-request-access';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../lib/workspace-validation';
import { WorkspaceError } from '../../../../lib/record-scope';

type Db = NonNullable<ReturnType<typeof getSupabaseServerClient>>;
type RawCredit = Omit<PerformanceCredit, 'written_premium' | 'policies'> & {
  written_premium: number | string;
  policies: PerformancePolicy | PerformancePolicy[] | null;
};

async function authorize(request: NextRequest): Promise<{ db: Db; actor: string; tasks: boolean } | NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireAgencyReportsAccess(session.teamAccess);
    const member = await db.from('agency_members').select('role,active').eq('user_id', session.user.id).maybeSingle<{ role: string; active: boolean }>();
    if (member.error) throw databaseError(member.error);
    if (!member.data?.active || !['owner', 'admin'].includes(member.data.role)) throw new WorkspaceError('Administrator access is required.', 403);
    return { db, actor: session.user.id, tasks: hasTeamPermission(session.teamAccess, 'tasks.view') };
  } catch (error) {
    return workspaceApiError(error, 'agent-performance/access');
  }
}

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await authorize(request);
  if (auth instanceof NextResponse) return auth;
  const params = request.nextUrl.searchParams;
  const range = params.get('range') ?? 'mtd';
  const carrier = (params.get('carrier') ?? 'all').trim();
  const agent = params.get('agent') ?? 'all';
  if (!isReportRangeKey(range) || !carrier || carrier.length > 200 || (agent !== 'all' && agent !== 'unassigned' && !isUuid(agent))) {
    return NextResponse.json({ message: 'Choose a valid period, carrier, and agent.' }, { status: 400 });
  }
  if (params.get('section') && params.get('section') !== 'policies') return NextResponse.json({ message: 'Choose a valid report section.' }, { status: 400 });
  if (params.has('format') && !['csv', 'policies-csv'].includes(params.get('format') ?? '')) return NextResponse.json({ message: 'Choose a valid export format.' }, { status: 400 });
  if (params.has('format') && params.has('section')) return NextResponse.json({ message: 'Choose a valid export format.' }, { status: 400 });
  try {
    const timeZone = await getAgencyTimeZone(auth.db);
    const { start, end } = getReportDateRange(range, new Date(), timeZone);
    const members: PerformanceMember[] = [];
    for (let offset = 0; ; offset += 500) {
      const memberResult = await auth.db.from('agency_members').select('user_id,team_name,email,active')
        .order('user_id').range(offset, offset + 499).returns<PerformanceMember[]>();
      if (memberResult.error) throw databaseError(memberResult.error);
      if (!memberResult.data) throw new Error('The team directory was unavailable.');
      members.push(...memberResult.data);
      if (memberResult.data.length < 500) break;
    }

    if (params.get('section') === 'policies') {
      const page = Number(params.get('page') ?? '0');
      const search = (params.get('search') ?? '').trim();
      if (!Number.isSafeInteger(page) || page < 0 || page > 10000 || search.length > 100) throw new WorkspaceError('Choose a valid policy search.', 400);
      let query = auth.db.from('policies').select('id,client_id,insured_name,carrier,policy_number,status,premium,effective_date,policy_sales_credits(policy_id,seller_user_id,bound_on,written_premium,revision)');
      if (search) query = query.ilike('insured_name', `%${search.replace(/[%_\\]/g, '\\$&')}%`);
      const result = await query.order('created_at', { ascending: false }).order('id').range(page * 25, page * 25 + 25);
      if (result.error) throw databaseError(result.error);
      if (!result.data) throw new Error('The policy list was unavailable.');
      return NextResponse.json({ members, policies: result.data.slice(0, 25), hasMore: result.data.length > 25 });
    }

    const credits: PerformanceCredit[] = [];
    for (let offset = 0; ; offset += 500) {
      let query = auth.db.from('policy_sales_credits')
        .select('policy_id,seller_user_id,bound_on,written_premium,revision,policies!inner(id,client_id,insured_name,carrier,status)')
        .gte('bound_on', start).lte('bound_on', end);
      if (carrier !== 'all') query = query.eq('policies.carrier', carrier);
      const result = await query.order('policy_id').range(offset, offset + 499).returns<RawCredit[]>();
      if (result.error) throw databaseError(result.error);
      if (!result.data) throw new Error('Sales credits were unavailable.');
      for (const raw of result.data) {
        const policy = Array.isArray(raw.policies) ? raw.policies[0] : raw.policies;
        const premium = Number(raw.written_premium);
        if (!policy || !Number.isFinite(premium) || premium < 0) throw new Error('Sales credit data was invalid.');
        credits.push({ ...raw, policies: policy, written_premium: premium });
      }
      if (result.data.length < 500) break;
    }
    let tasks: PerformanceTask[] | null = null;
    if (auth.tasks) {
      const from = agencyInputToIso(`${start}T00:00`, timeZone);
      const to = agencyInputToIso(`${addAgencyDays(end, 1, timeZone)}T00:00`, timeZone);
      if (!from || !to) throw new Error('The reporting period could not be calculated in the agency time zone.');
      tasks = [];
      for (let offset = 0; ; offset += 500) {
        const result = await auth.db.from('active_workspace_tasks').select('assignee,due_date,completed_at')
          .eq('status', 'completed').gte('completed_at', from).lt('completed_at', to)
          .order('id').range(offset, offset + 499).returns<PerformanceTask[]>();
        if (result.error) throw databaseError(result.error);
        if (!result.data) throw new Error('Task performance was unavailable.');
        tasks.push(...result.data);
        if (result.data.length < 500) break;
      }
    }
    if (agent !== 'all' && agent !== 'unassigned' && !members.some((member) => member.user_id === agent)) throw new WorkspaceError('Choose an agency member.', 400);
    const rows = agentPerformance(members, credits, tasks)
      .filter((row) => (row.active || row.policies.length > 0 || (row.timed ?? 0) > 0 || (row.untimed ?? 0) > 0)
        && (agent === 'all' || (agent === 'unassigned' ? row.id === null : row.id === agent)));
    if (params.get('format') === 'policies-csv') {
      const lines = [
        ['Agent', 'Insured', 'Carrier', 'Bind date', 'Recorded premium', 'Current status', 'Period start', 'Period end', 'Carrier filter', 'Agent filter'],
        ...rows.flatMap((row) => row.policies.map((credit) => [row.name, credit.policies.insured_name, credit.policies.carrier,
          credit.bound_on, credit.written_premium.toFixed(2), credit.policies.status, start, end, carrier, agent])),
      ].map((line) => line.map(csvCell).join(','));
      return new NextResponse(`\uFEFF${lines.join('\r\n')}\r\n`, { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="agent-production-policies.csv"', 'Cache-Control': 'no-store',
      } });
    }
    if (params.get('format') === 'csv') {
      const onTime = rows.reduce((sum, row) => sum + (row.onTime ?? 0), 0);
      const timed = rows.reduce((sum, row) => sum + (row.timed ?? 0), 0);
      const lines = [
        ['Rank', 'Agent', 'Active', 'Bound policies', 'Written premium', 'On-time tasks', 'Timed completed tasks', 'On-time rate', 'Period start', 'Period end', 'Carrier', 'Agent filter'],
        ...rows.map((row) => [row.rank ?? '', row.name, row.id === null ? '' : row.active ? 'Yes' : 'No', row.policies.length, row.premium.toFixed(2),
          row.onTime ?? '', row.timed ?? '', row.timed ? `${(100 * row.onTime! / row.timed).toFixed(1)}%` : '', start, end, carrier, agent]),
        ['', 'Total', '', rows.reduce((sum, row) => sum + row.policies.length, 0), rows.reduce((sum, row) => sum + row.premium, 0).toFixed(2),
          tasks ? onTime : '', tasks ? timed : '', timed ? `${(100 * onTime / timed).toFixed(1)}%` : '', start, end, carrier, agent],
      ].map((line) => line.map(csvCell).join(','));
      return new NextResponse(`\uFEFF${lines.join('\r\n')}\r\n`, { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="agent-performance.csv"', 'Cache-Control': 'no-store',
      } });
    }
    return NextResponse.json({ filters: { start, end, range, carrier, agent }, members, rows });
  } catch (error) {
    return workspaceApiError(error, 'agent-performance/report');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorize(request);
  if (auth instanceof NextResponse) return auth;
  try {
    assertSameOriginJson(request);
    const body: unknown = await workspaceBody(request);
    if (!isRecord(body) || !isUuid(body.policyId) || (body.sellerId !== null && !isUuid(body.sellerId))
      || typeof body.boundOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.boundOn)
      || !Number.isInteger(body.revision) || typeof body.revision !== 'number' || body.revision < 0
      || typeof body.premium !== 'number' || !Number.isFinite(body.premium) || body.premium < 0
      || body.premium > 9999999999.99 || Math.abs(body.premium * 100 - Math.round(body.premium * 100)) > 0.00001) {
      throw new WorkspaceError('Enter a valid policy, agent, bind date, and premium.', 400);
    }
    const timeZone = await getAgencyTimeZone(auth.db);
    const today = agencyDateTimeInput(new Date(), timeZone).slice(0, 10);
    if (!agencyInputToIso(`${body.boundOn}T12:00`, timeZone) || body.boundOn > today) throw new WorkspaceError('Enter a valid bind date that is not in the future.', 400);
    const result = await auth.db.rpc('save_policy_sales_credit', {
      p_actor: auth.actor, p_policy: body.policyId, p_seller: body.sellerId, p_bound_on: body.boundOn,
      p_premium: body.premium, p_revision: body.revision,
    });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ credit: result.data });
  } catch (error) {
    return workspaceApiError(error, 'agent-performance/save');
  }
}
