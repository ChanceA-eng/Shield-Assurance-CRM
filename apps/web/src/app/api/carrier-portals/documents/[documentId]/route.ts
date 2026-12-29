import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { accountMembership } from '../../../../../lib/agency-access';
import { contentDisposition, downloadStoredObject } from '../../../../../lib/account-documents';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { hasTeamPermission } from '../../../../../lib/team-request-access';
import { databaseError, workspaceApiError } from '../../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../../lib/workspace-validation';

async function documentRow(request: NextRequest, id: string): Promise<{
  db: NonNullable<ReturnType<typeof getSupabaseServerClient>>;
  file: { storage_path: string; file_name: string; content_type: string; file_size: number };
}> {
  const session = await getApiSession(request);
  if (session.error) throw new WorkspaceError('Unauthorized.', 401);
  const db = getSupabaseServerClient();
  if (!db) throw new WorkspaceError('Carrier documents are unavailable.', 503);
  const member = await accountMembership(db, session.user.id);
  if (!member?.active || !(member.role === 'owner' || member.role === 'admin'
    || hasTeamPermission(session.teamAccess, 'integrations.manage'))) {
    throw new WorkspaceError('Carrier management is required.', 403);
  }
  const result = await db.from('carrier_platform_documents')
    .select('storage_path,file_name,content_type,file_size').eq('id', id).maybeSingle();
  if (result.error) throw databaseError(result.error);
  if (!isRecord(result.data) || typeof result.data.storage_path !== 'string' || typeof result.data.file_name !== 'string'
    || typeof result.data.content_type !== 'string' || typeof result.data.file_size !== 'number') {
    throw new WorkspaceError('Document not found.', 404);
  }
  return { db, file: result.data as { storage_path: string; file_name: string; content_type: string; file_size: number } };
}

export async function GET(request: NextRequest, context: { params: Promise<{ documentId: string }> }): Promise<NextResponse> {
  try {
    const { documentId } = await context.params;
    if (!isUuid(documentId)) throw new WorkspaceError('Choose a valid document.', 400);
    const { db, file } = await documentRow(request, documentId);
    const stored = await downloadStoredObject(db, { bucket: 'carrier-documents', path: file.storage_path });
    if (!stored.ok) throw new WorkspaceError('Document download is unavailable. Retry.', stored.status);
    const bytes = await stored.blob.arrayBuffer();
    return new NextResponse(bytes, { headers: {
      'Content-Type': file.content_type, 'Content-Length': String(bytes.byteLength),
      'Content-Disposition': contentDisposition(file.file_name, 'attachment'),
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) { return workspaceApiError(error, 'carrier-portals/document-download'); }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ documentId: string }> }): Promise<NextResponse> {
  try {
    const { documentId } = await context.params;
    if (!isUuid(documentId)) throw new WorkspaceError('Choose a valid document.', 400);
    const { db, file } = await documentRow(request, documentId);
    const origin = request.headers.get('origin');
    if (!origin || request.headers.get('sec-fetch-site') === 'cross-site' || new URL(origin).origin !== request.nextUrl.origin) {
      throw new WorkspaceError('Remove files from the CRM.', 403);
    }
    const removed = await db.storage.from('carrier-documents').remove([file.storage_path]);
    if (removed.error) throw new WorkspaceError('Document removal failed. Retry.', 503);
    const deleted = await db.from('carrier_platform_documents').delete().eq('id', documentId);
    if (deleted.error) throw databaseError(deleted.error);
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'carrier-portals/document-delete'); }
}
