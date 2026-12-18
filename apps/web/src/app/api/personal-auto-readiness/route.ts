import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isRecordType, type RecordTarget, type WorkspaceAsset } from '@crm/shared';
import { apiActorName, getApiSession } from '../../../lib/api-auth';
import { agencyDateTimeInput } from '../../../lib/agency-time';
import { getAgencyTimeZone } from '../../../lib/automation-settings';
import { autoDecisionReview } from '../../../lib/personal-auto-decision';
import type { QuoteIntakeJob } from '../../../lib/quote-intake-result';
import { isAssignedTo } from '../../../lib/record-owners';
import { recordFilter, type RecordScope, WorkspaceError } from '../../../lib/record-scope';
import { staffRecordScope } from '../../../lib/staff-records';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { accountDocumentReadScope, hasTeamPermission, type RequestAccess } from '../../../lib/team-request-access';
import { assertSameOriginJson, databaseError, workspaceApiError, workspaceBody } from '../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../lib/workspace-validation';

type Contact = { id: string; full_name: string | null; email: string | null; phone: string | null; address: string | null;
  account_id?: string | null; agent_user_id: string | null; csr_user_id: string | null };
type Decision = { id: string; actor_name: string; decision: 'ready' | 'exception'; reason: string | null;
  fingerprint: string; snapshot: ReturnType<typeof autoDecisionReview>['snapshot']; created_at: string };

function targetOf(request: NextRequest): RecordTarget {
  const type = request.nextUrl.searchParams.get('record_type');
  const id = request.nextUrl.searchParams.get('record_id');
  if (!isRecordType(type) || !isUuid(id)) throw new WorkspaceError('Choose a valid lead or account.', 400);
  return { type, id };
}

async function loadReview(db: SupabaseClient, actor: string, access: RequestAccess | undefined, target: RecordTarget, write: boolean) {
  const allowed = await db.rpc('personal_auto_decision_scope', { p_actor: actor, p_type: target.type, p_id: target.id });
  if (allowed.error) throw databaseError(allowed.error);
  if (!isRecord(allowed.data) || !(allowed.data.client_id === null || isUuid(allowed.data.client_id))) {
    throw new WorkspaceError('Readiness authorization is unavailable.', 503);
  }
  const clientId = allowed.data.client_id;
  const profileScope = staffRecordScope(access, target.type === 'lead' ? 'leads' : 'accounts');
  if (!profileScope) throw new WorkspaceError('You do not have access to this record.', 403);
  const profile = await db.from(target.type === 'lead' ? 'leads' : 'clients')
    .select(`id,full_name,email,phone,address,agent_user_id,csr_user_id${target.type === 'lead' ? ',account_id' : ''}`)
    .eq('id', target.id).maybeSingle<Contact>();
  if (profile.error) throw databaseError(profile.error);
  const policy = write ? 'policies.edit' : 'policies.view';
  const assignedPolicy = access?.mode === 'restricted' && access.grants[policy] === 'assigned';
  if (!profile.data || ((profileScope === 'assigned' || assignedPolicy) && !isAssignedTo(profile.data, actor))) {
    throw new WorkspaceError('Record not found.', 404);
  }
  if (target.type === 'lead' && (profile.data.account_id ?? null) !== clientId) {
    throw new WorkspaceError('The linked account changed. Refresh the review.', 409);
  }
  if (clientId) {
    const documentScope = accountDocumentReadScope(access);
    if (!documentScope) throw new WorkspaceError('Quote document access is required for this review.', 403);
    const account = await db.from('clients').select('id,agent_user_id,csr_user_id').eq('id', clientId)
      .maybeSingle<{ id: string; agent_user_id: string | null; csr_user_id: string | null }>();
    if (account.error) throw databaseError(account.error);
    const assigned = documentScope === 'assigned' || assignedPolicy;
    if (!account.data || (assigned && !isAssignedTo(account.data, actor))) throw new WorkspaceError('Account not found.', 404);
  }
  const scope: RecordScope = { target, leadId: target.type === 'lead' ? target.id : null, clientId, name: profile.data.full_name ?? '' };
  const assets: WorkspaceAsset[] = [];
  for (let page = 0; ; page++) {
    if (page > 10000) throw new WorkspaceError('Too many assets to review.', 503);
    const result = await db.from('client_assets')
      .select('id,client_id,lead_id,title,asset_type,value,metadata,archived_at,created_at,updated_at,created_by,updated_by')
      .or(recordFilter(scope)).is('archived_at', null).in('asset_type', ['vehicle', 'driver']).order('id')
      .range(page * 100, page * 100 + 99).returns<WorkspaceAsset[]>();
    if (result.error) throw databaseError(result.error);
    if (!result.data) throw new WorkspaceError('Asset review is unavailable. Try again.', 503);
    assets.push(...result.data);
    if (result.data.length < 100) break;
  }
  const jobs: QuoteIntakeJob[] = [];
  if (clientId) {
    for (let page = 0; ; page++) {
      if (page > 10000) throw new WorkspaceError('Too many quote documents to review.', 503);
      let query = db.from('quote_intake_jobs')
        .select('id,client_id,lead_id,file_id,purpose,reviewed_sources,state,attempts,result,error_code,created_at,updated_at,file:client_files!quote_intake_jobs_file_id_fkey(file_name)')
        .eq('client_id', clientId).eq('purpose', 'quote');
      if (target.type === 'lead') query = query.eq('lead_id', target.id);
      const result = await query.order('id').range(page * 100, page * 100 + 99).returns<QuoteIntakeJob[]>();
      if (result.error) throw databaseError(result.error);
      if (!result.data) throw new WorkspaceError('Quote document review is unavailable. Try again.', 503);
      jobs.push(...result.data);
      if (result.data.length < 100) break;
    }
  }
  const today = agencyDateTimeInput(new Date(), await getAgencyTimeZone(db)).slice(0, 10);
  return { clientId, ...autoDecisionReview(target, clientId, profile.data, assets, jobs, today) };
}

async function handle(request: NextRequest, write: boolean): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  if (!hasTeamPermission(session.teamAccess, write ? 'policies.edit' : 'policies.view', 'assigned')) {
    return NextResponse.json({ message: 'Policy access is required.' }, { status: 403 });
  }
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });
  try {
    const target = targetOf(request);
    const body = write ? (assertSameOriginJson(request), await workspaceBody(request)) : null;
    if (body && (body.decision !== 'ready' && body.decision !== 'exception'
      || typeof body.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(body.fingerprint)
      || (body.decision === 'exception' && (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 2000)))) {
      throw new WorkspaceError('Choose a decision and provide an exception reason when required.', 400);
    }
    const review = await loadReview(db, session.user.id, session.teamAccess, target, write);
    if (body) {
      if (body.fingerprint !== review.fingerprint) throw new WorkspaceError('The review changed. Refresh and review the current information.', 409);
      if (body.decision === 'ready' && !review.canMarkReady) {
        throw new WorkspaceError('Resolve the missing information and warnings, or record an exception with a reason.', 409);
      }
      const saved = await db.rpc('record_personal_auto_decision', {
        p_actor: session.user.id, p_type: target.type, p_id: target.id, p_client: review.clientId,
        p_actor_name: apiActorName(session.user).slice(0, 300), p_decision: body.decision,
        p_reason: body.decision === 'exception' && typeof body.reason === 'string' ? body.reason.trim() : null,
        p_fingerprint: review.fingerprint, p_snapshot: review.snapshot,
      });
      if (saved.error) throw databaseError(saved.error);
      return NextResponse.json({ saved: true }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
    }
    const history = await db.from('personal_auto_readiness_decisions')
      .select('id,actor_name,decision,reason,fingerprint,snapshot,created_at').eq('record_type', target.type).eq('record_id', target.id)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(25).returns<Decision[]>();
    if (history.error) throw databaseError(history.error);
    if (!history.data) throw new WorkspaceError('Decision history is unavailable. Try again.', 503);
    return NextResponse.json({ ...review, decision: history.data[0] ?? null, history: history.data },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'personal-auto-readiness');
  }
}

export const GET = (request: NextRequest): Promise<NextResponse> => handle(request, false);
export const POST = (request: NextRequest): Promise<NextResponse> => handle(request, true);
