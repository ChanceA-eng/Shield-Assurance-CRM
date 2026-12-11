import { NextRequest, NextResponse } from 'next/server';
import { apiActorName, getApiSession } from '../../../../../lib/api-auth';
import { checkAccountUploadAccess } from '../../../../../lib/account-upload-access';
import { mineFilter } from '../../../../../lib/record-owners';
import { storedLocation, type ClientFileRecord } from '../../../../../lib/account-documents';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { accountDocumentReadScope, hasTeamPermission } from '../../../../../lib/team-request-access';
import { workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { isUuid } from '../../../../../lib/workspace-validation';

const extensions = /\.(pdf|png|jpe?g|webp|docx|xlsx|xls|csv|txt|eml|msg)$/i;
const unavailable = (): WorkspaceError => new WorkspaceError('Quote processing storage is unavailable. Contact your administrator.', 503);

async function handle(request: NextRequest, context: { params: Promise<{ clientId: string }> }, method: 'GET' | 'POST' | 'PATCH'): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });
  try {
    const { clientId } = await context.params;
    if (!isUuid(clientId)) throw new WorkspaceError('Choose a valid account.', 400);
    const permission = method === 'GET' ? 'policies.view' : 'policies.edit';
    const documentScope = accountDocumentReadScope(session.teamAccess);
    if (!documentScope || !hasTeamPermission(session.teamAccess, permission, 'assigned')) {
      throw new WorkspaceError('You do not have access to quote documents.', 403);
    }
    const account = db.from('clients').select('id').eq('id', clientId);
    if (documentScope === 'assigned' || (session.teamAccess?.mode === 'restricted'
      && session.teamAccess.grants[permission] === 'assigned')) account.or(mineFilter(session.user.id));
    const found = await account.maybeSingle();
    if (found.error) throw unavailable();
    if (!found.data) throw new WorkspaceError('Account not found.', 404);
    if (method === 'GET') {
      if (request.nextUrl.searchParams.get('health') === '1') {
        const status = await db.from('quote_intake_worker_status').select('seen_at').eq('id', true).maybeSingle<{ seen_at: string }>();
        if (status.error) throw unavailable();
        const age = status.data ? Date.now() - Date.parse(status.data.seen_at) : Number.POSITIVE_INFINITY;
        return NextResponse.json({ available: age >= 0 && age < 5 * 60 * 1000 }, { headers: { 'Cache-Control': 'private, no-store' } });
      }
      const page = Number(request.nextUrl.searchParams.get('page') ?? 0);
      if (!Number.isSafeInteger(page) || page < 0 || page > 10000) throw new WorkspaceError('Invalid quote document page.', 400);
      const purpose = request.nextUrl.searchParams.get('purpose') ?? 'quote';
      if (purpose !== 'quote' && purpose !== 'policy') throw new WorkspaceError('Choose a valid document type.', 400);
      const result = await db.from('quote_intake_jobs')
        .select('id,client_id,lead_id,file_id,purpose,reviewed_sources,state,attempts,result,error_code,created_at,updated_at,file:client_files!quote_intake_jobs_file_id_fkey(file_name)')
        .eq('client_id', clientId).eq('purpose', purpose).order('created_at', { ascending: false }).order('id')
        .range(page * 100, page * 100 + 99);
      if (result.error) throw unavailable();
      return NextResponse.json(result.data ?? [], { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const origin = request.headers.get('origin');
    const allowed = [request.nextUrl.origin, process.env.CRM_WEB_ORIGIN].filter(Boolean);
    if (!origin || !allowed.includes(origin) || request.headers.get('sec-fetch-site') === 'cross-site'
      || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
      throw new WorkspaceError('Submit quote documents from this CRM.', 403);
    }
    const denied = await checkAccountUploadAccess(db, session.teamAccess, session.user.id, clientId);
    if (denied) return denied;
    const body = await workspaceBody(request);
    if (method === 'PATCH') {
      if (body.action === 'reviewed') {
        if (!isUuid(body.id) || !isUuid(body.record_id) || typeof body.source_index !== 'number'
          || !Number.isSafeInteger(body.source_index) || body.source_index < 0) throw new WorkspaceError('Select a valid reviewed document.', 400);
        const marked = await db.rpc('mark_insurance_intake_reviewed', {
          p_account: clientId, p_job: body.id, p_index: body.source_index, p_record: body.record_id,
        });
        if (marked.error?.code === '23505') {
          throw new WorkspaceError('This document source was already reviewed for another record. Check the saved records before continuing.', 409);
        }
        if (marked.error || marked.data !== true) throw new WorkspaceError('The record was saved, but document review could not be completed. Retry.', 409);
        return NextResponse.json({ reviewed: true });
      }
      if (!isUuid(body.id)) throw new WorkspaceError('Select a quote document to retry.', 400);
      const result = await db.from('quote_intake_jobs').update({ state: 'queued', attempts: 0, error_code: null, updated_at: new Date().toISOString() })
        .eq('id', body.id).eq('client_id', clientId).eq('state', 'failed').select('id').maybeSingle();
      if (result.error) throw unavailable();
      if (!result.data) throw new WorkspaceError('Only a failed quote document can be retried.', 409);
      return NextResponse.json(result.data);
    }
    if (!isUuid(body.file_id) || (body.lead_id != null && !isUuid(body.lead_id))) throw new WorkspaceError('Select a valid stored document and lead.', 400);
    const file = await db.from('client_files').select('id,client_id,file_name,file_url,file_type,file_size,status,metadata,uploaded_at,created_at')
      .eq('id', body.file_id).eq('client_id', clientId).maybeSingle<ClientFileRecord>();
    if (file.error) throw unavailable();
    if (!file.data || file.data.status !== 'stored' || !storedLocation(file.data)) throw new WorkspaceError('Choose a stored document on this account.', 404);
    if (!extensions.test(file.data.file_name)) throw new WorkspaceError('Use a PDF, PNG, JPEG, WebP, DOCX, XLSX, XLS, CSV, TXT, EML or MSG file.', 415);
    const purpose = body.purpose ?? 'quote';
    if (purpose !== 'quote' && purpose !== 'policy') throw new WorkspaceError('Choose a valid document type.', 400);
    const result = await db.rpc('enqueue_insurance_intake', {
      p_account: clientId, p_lead: body.lead_id ?? null, p_file: body.file_id, p_actor: apiActorName(session.user), p_purpose: purpose,
    });
    if (result.error) {
      if (result.error.code === '23514') throw new WorkspaceError('The document or linked lead is no longer available on this account.', 409);
      throw unavailable();
    }
    return NextResponse.json(result.data, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'quote-intake');
  }
}

export const GET = (request: NextRequest, context: { params: Promise<{ clientId: string }> }): Promise<NextResponse> => handle(request, context, 'GET');
export const POST = (request: NextRequest, context: { params: Promise<{ clientId: string }> }): Promise<NextResponse> => handle(request, context, 'POST');
export const PATCH = (request: NextRequest, context: { params: Promise<{ clientId: string }> }): Promise<NextResponse> => handle(request, context, 'PATCH');
