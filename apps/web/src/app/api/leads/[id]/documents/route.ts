import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { ACCOUNT_DOCUMENT_BUCKET, contentDisposition, sanitizeDocumentName, validateUploadRequest, verifyStoredObject } from '../../../../../lib/account-documents';
import { issueUploadConfirmation, verifyUploadConfirmation } from '../../../../../lib/account-upload-access';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { hasTeamPermission } from '../../../../../lib/team-request-access';
import { mineFilter } from '../../../../../lib/record-owners';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { isUuid } from '../../../../../lib/workspace-validation';

interface DocumentRow { id: string; lead_id: string; file_name: string; content_type: string; file_size: number; storage_path: string; uploaded_at: string }
type Context = { params: Promise<{ id: string }> };
const columns = 'id,lead_id,file_name,content_type,file_size,storage_path,uploaded_at';

async function handle(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const session = await getApiSession(request);
    if (session.error) return session.error;
    const { id } = await context.params;
    if (!isUuid(id)) throw new WorkspaceError('Choose a valid lead.', 400);
    const read = request.method === 'GET';
    const permission = read ? 'documents.view' : request.method === 'DELETE' ? 'documents.delete' : 'documents.edit';
    const required = ['leads.view', 'documents.view', permission] as const;
    if (!required.every((item) => hasTeamPermission(session.teamAccess, item, 'assigned'))) {
      throw new WorkspaceError('You do not have access to these lead documents.', 403);
    }
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Document storage is unavailable.', 503);
    const lead = db.from('leads').select('id').eq('id', id);
    if (required.some((item) => !hasTeamPermission(session.teamAccess, item))) lead.or(mineFilter(session.user.id));
    const found = await lead.maybeSingle();
    if (found.error) throw databaseError(found.error);
    if (!found.data) throw new WorkspaceError('Lead not found.', 404);
    const view = (row: DocumentRow) => ({
      id: row.id, file_name: row.file_name, uploaded_at: row.uploaded_at, file_size: row.file_size,
      download_url: `/api/leads/${id}/documents?file_id=${row.id}`,
    });
    const fileId = request.nextUrl.searchParams.get('file_id');
    if (read && !fileId) {
      const page = Number(request.nextUrl.searchParams.get('page') ?? 0);
      if (!Number.isSafeInteger(page) || page < 0) throw new WorkspaceError('Choose a valid document page.', 400);
      const rows = await db.from('lead_documents').select(columns).eq('lead_id', id)
        .order('uploaded_at', { ascending: false }).order('id').range(page * 100, page * 100 + 99);
      if (rows.error) throw databaseError(rows.error);
      return NextResponse.json((rows.data as DocumentRow[]).map(view), { headers: { 'Cache-Control': 'private, no-store' } });
    }
    if (read || request.method === 'DELETE') {
      if (!isUuid(fileId)) throw new WorkspaceError('Choose a valid document.', 400);
      const row = await db.from('lead_documents').select(columns).eq('lead_id', id).eq('id', fileId).maybeSingle<DocumentRow>();
      if (row.error) throw databaseError(row.error);
      if (!row.data) throw new WorkspaceError('Document not found.', 404);
      if (read) {
        const stored = await db.storage.from(ACCOUNT_DOCUMENT_BUCKET).download(row.data.storage_path);
        if (stored.error || !stored.data) throw new WorkspaceError('The stored document could not be downloaded.', 502);
        return new NextResponse(stored.data, { headers: {
          'Content-Type': 'application/octet-stream', 'Content-Disposition': contentDisposition(row.data.file_name, 'attachment'),
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        } });
      }
      const removed = await db.storage.from(ACCOUNT_DOCUMENT_BUCKET).remove([row.data.storage_path]);
      if (removed.error) throw new WorkspaceError('The stored document could not be removed.', 502);
      const deleted = await db.from('lead_documents').delete().eq('lead_id', id).eq('id', fileId);
      if (deleted.error) throw databaseError(deleted.error);
      return NextResponse.json({ deleted: true });
    }
    const body = await workspaceBody(request);
    const upload = validateUploadRequest({ fileName: body.file_name, contentType: body.content_type, size: body.file_size });
    if (!upload.ok) throw new WorkspaceError(upload.message, upload.status);
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new WorkspaceError('Document confirmation is unavailable.', 503);
    if (body.action === 'start') {
      const path = `leads/${id}/${randomUUID()}/${sanitizeDocumentName(upload.fileName)}`;
      const ticket = await db.storage.from(ACCOUNT_DOCUMENT_BUCKET).createSignedUploadUrl(path);
      if (ticket.error || !ticket.data?.signedUrl) throw new WorkspaceError('Document storage could not start the upload.', 502);
      return NextResponse.json({
        upload: { storage_path: path, signed_url: ticket.data.signedUrl, content_type: upload.contentType,
          confirmation: issueUploadConfirmation(key, { ...upload, actor: session.user.id, path }) },
        file: { file_name: upload.fileName, content_type: upload.contentType, file_size: upload.size },
      }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
    }
    const path = body.storage_path;
    if (body.action !== 'complete' || typeof path !== 'string' || !path.startsWith(`leads/${id}/`)
      || !verifyUploadConfirmation(key, body.confirmation, { ...upload, actor: session.user.id, path })) {
      throw new WorkspaceError('This upload cannot be confirmed. Start a new upload.', 403);
    }
    const stored = await verifyStoredObject(db, path, upload.size);
    if (!stored.ok) throw new WorkspaceError(stored.message, stored.status);
    const row = await db.from('lead_documents').upsert({
      lead_id: id, storage_path: path, file_name: upload.fileName, content_type: upload.contentType, file_size: upload.size, uploaded_by: session.user.id,
    }, { onConflict: 'storage_path', ignoreDuplicates: true });
    if (row.error) throw databaseError(row.error);
    const recorded = await db.from('lead_documents').select(columns).eq('lead_id', id).eq('storage_path', path).single<DocumentRow>();
    if (recorded.error) throw databaseError(recorded.error);
    return NextResponse.json(view(recorded.data), { status: 201 });
  } catch (error) { return workspaceApiError(error, 'leads/documents'); }
}
export const GET = (request: NextRequest, context: Context): Promise<NextResponse> => handle(request, context);
export const POST = (request: NextRequest, context: Context): Promise<NextResponse> => handle(request, context);
export const DELETE = (request: NextRequest, context: Context): Promise<NextResponse> => handle(request, context);
