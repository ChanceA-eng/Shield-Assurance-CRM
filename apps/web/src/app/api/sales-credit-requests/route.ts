import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../lib/api-auth';
import { agencyDateTimeInput, agencyInputToIso } from '../../../lib/agency-time';
import { getAgencyTimeZone } from '../../../lib/automation-settings';
import { WorkspaceError } from '../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { hasTeamPermission } from '../../../lib/team-request-access';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../lib/workspace-api';
import { isUuid } from '../../../lib/workspace-validation';

async function authorize(request: NextRequest) {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  const result = await db.from('agency_members').select('role,active').eq('user_id', session.user.id)
    .maybeSingle<{ role: string; active: boolean }>();
  if (result.error) throw databaseError(result.error);
  if (!result.data?.active) throw new WorkspaceError('An active agency membership is required.', 403);
  return { db, actor: session.user.id,
    reviewer: ['owner', 'admin'].includes(result.data.role) && hasTeamPermission(session.teamAccess, 'reports.view') };
}

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorize(request);
    if (auth instanceof NextResponse) return auth;
    const params = request.nextUrl.searchParams;
    const page = Number(params.get('page') ?? '0');
    if (!Number.isSafeInteger(page) || page < 0 || page > 10000) throw new WorkspaceError('Choose a valid page.', 400);
    if (params.get('section') === 'policies') {
      if (!auth.reviewer) throw new WorkspaceError('Administrator access is required.', 403);
      const search = (params.get('search') ?? '').trim();
      if (!search || search.length > 100) throw new WorkspaceError('Enter a policy number.', 400);
      const result = await auth.db.from('policies')
        .select('id,insured_name,carrier,policy_number,policy_sales_credits(seller_user_id,bound_on,written_premium,revision)')
        .ilike('policy_number', `%${search.replace(/[%_\\]/g, '\\$&')}%`)
        .order('created_at', { ascending: false }).order('id').range(page * 25, page * 25 + 25);
      if (result.error) throw databaseError(result.error);
      if (!result.data) throw new Error('Policy search was unavailable.');
      return NextResponse.json({ policies: result.data.slice(0, 25), more: result.data.length > 25 }, { headers });
    }
    if (params.has('section')) throw new WorkspaceError('Choose a valid section.', 400);
    const status = params.get('status') ?? 'pending';
    if (!['pending', 'approved', 'declined'].includes(status)) throw new WorkspaceError('Choose a valid status.', 400);
    let query = auth.db.from('sales_credit_requests')
      .select('id,submitted_by,insured_name,policy_number,carrier,bound_on,written_premium,status,created_at,decline_reason,seller_user_id')
      .eq('status', status);
    if (!auth.reviewer) query = query.eq('submitted_by', auth.actor);
    const result = await query.order('created_at', { ascending: false }).order('id').range(page * 25, page * 25 + 25);
    if (result.error) throw databaseError(result.error);
    if (!result.data) throw new Error('Sales credit requests were unavailable.');
    let members: Array<{ user_id: string; team_name: string | null; email: string | null; active: boolean }> = [];
    if (auth.reviewer) {
      for (let offset = 0; ; offset += 500) {
        const directory = await auth.db.from('agency_members').select('user_id,team_name,email,active')
          .order('user_id').range(offset, offset + 499);
        if (directory.error) throw databaseError(directory.error);
        if (!directory.data) throw new Error('The team directory was unavailable.');
        members = members.concat(directory.data);
        if (directory.data.length < 500) break;
      }
    }
    return NextResponse.json({ reviewer: auth.reviewer, actor: auth.actor, members, rows: result.data.slice(0, 25), more: result.data.length > 25 }, { headers });
  } catch (error) {
    return workspaceApiError(error, 'sales-credit-requests/read');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorize(request);
    if (auth instanceof NextResponse) return auth;
    assertSameOriginJson(request);
    const body = await workspaceBody(request);
    const insured = typeof body.insured === 'string' ? body.insured.trim() : '';
    const number = typeof body.number === 'string' ? body.number.trim() : '';
    const carrier = typeof body.carrier === 'string' ? body.carrier.trim() : '';
    if (!isUuid(body.id) || !insured || insured.length > 200 || !number || number.length > 100 || !carrier || carrier.length > 200
      || typeof body.boundOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.boundOn)
      || typeof body.premium !== 'number' || !Number.isFinite(body.premium) || body.premium < 0 || body.premium > 9999999999.99
      || Math.abs(body.premium * 100 - Math.round(body.premium * 100)) > 0.00001) {
      throw new WorkspaceError('Enter valid policy and sales details.', 400);
    }
    const zone = await getAgencyTimeZone(auth.db);
    if (!agencyInputToIso(`${body.boundOn}T12:00`, zone) || body.boundOn > agencyDateTimeInput(new Date(), zone).slice(0, 10)) {
      throw new WorkspaceError('Enter a valid bind date that is not in the future.', 400);
    }
    const result = await auth.db.rpc('submit_sales_credit_request', { p_actor: auth.actor, p_id: body.id, p_insured: insured,
      p_number: number, p_carrier: carrier, p_bound_on: body.boundOn, p_premium: body.premium });
    if (result.error) throw databaseError(result.error);
    if (result.data !== body.id) throw new Error('Invalid sales credit request receipt.');
    return NextResponse.json({ id: result.data }, { status: 201, headers });
  } catch (error) {
    return workspaceApiError(error, 'sales-credit-requests/submit');
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorize(request);
    if (auth instanceof NextResponse) return auth;
    if (!auth.reviewer) throw new WorkspaceError('Administrator access is required.', 403);
    assertSameOriginJson(request);
    const body = await workspaceBody(request);
    if (!isUuid(body.id) || !['approved', 'declined'].includes(String(body.outcome))) throw new WorkspaceError('Choose a valid request and decision.', 400);
    const approved = body.outcome === 'approved';
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (approved ? !isUuid(body.policy) || !isUuid(body.seller) || typeof body.revision !== 'number' || !Number.isSafeInteger(body.revision) || body.revision < 0
      : !reason || reason.length > 500) throw new WorkspaceError(approved ? 'Choose a policy and selling agent.' : 'Enter a reason for declining.', 400);
    const result = await auth.db.rpc('review_sales_credit_request', { p_actor: auth.actor, p_request: body.id, p_outcome: body.outcome,
      p_policy: approved ? body.policy : null, p_seller: approved ? body.seller : null, p_revision: approved ? body.revision : null,
      p_reason: approved ? null : reason });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ reviewed: true }, { headers });
  } catch (error) {
    return workspaceApiError(error, 'sales-credit-requests/review');
  }
}
