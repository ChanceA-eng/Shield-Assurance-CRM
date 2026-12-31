import { NextRequest, NextResponse } from 'next/server';
import { contentDisposition, downloadStoredObject } from '../../../../lib/account-documents';
import { getApiSession } from '../../../../lib/api-auth';
import { accountMembership } from '../../../../lib/agency-access';
import { WorkspaceError } from '../../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { hasTeamPermission } from '../../../../lib/team-request-access';
import { databaseError, workspaceApiError } from '../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../lib/workspace-validation';

interface MaterialRow {
  storage_path: string;
  file_name: string;
  content_type: string;
  file_size: number;
}

async function loadMaterial(request: NextRequest, materialId: string): Promise<{
  db: NonNullable<ReturnType<typeof getSupabaseServerClient>>;
  material: MaterialRow;
  userId: string;
  canDelete: boolean;
}> {
  const session = await getApiSession(request);
  if (session.error) throw new WorkspaceError('Unauthorized.', 401);
  if (!isUuid(materialId)) throw new WorkspaceError('Choose a valid client material.', 400);
  const db = getSupabaseServerClient();
  if (!db) throw new WorkspaceError('Client materials are unavailable.', 503);
  const result = await db.from('client_materials')
    .select('storage_path,file_name,content_type,file_size').eq('id', materialId).eq('active', true).maybeSingle();
  if (result.error) throw databaseError(result.error);
  if (!isRecord(result.data) || typeof result.data.storage_path !== 'string' || typeof result.data.file_name !== 'string'
    || typeof result.data.content_type !== 'string' || typeof result.data.file_size !== 'number') {
    throw new WorkspaceError('Client material not found.', 404);
  }
  const member = await accountMembership(db, session.user.id);
  const canDelete = Boolean(member?.active && (member.role === 'owner' || member.role === 'admin'
    || hasTeamPermission(session.teamAccess, 'agency.manage')
    || hasTeamPermission(session.teamAccess, 'integrations.manage')));
  return { db, material: result.data as unknown as MaterialRow, userId: session.user.id, canDelete };
}

export async function GET(request: NextRequest, context: { params: Promise<{ materialId: string }> }): Promise<NextResponse> {
  try {
    const { materialId } = await context.params;
    const { db, material } = await loadMaterial(request, materialId);
    const stored = await downloadStoredObject(db, { bucket: 'client-materials', path: material.storage_path });
    if (!stored.ok) throw new WorkspaceError('Client material download is unavailable. Retry.', stored.status);
    const bytes = await stored.blob.arrayBuffer();
    const inline = request.nextUrl.searchParams.get('disposition') === 'inline';
    return new NextResponse(bytes, { headers: {
      'Content-Type': material.content_type,
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': contentDisposition(material.file_name, inline ? 'inline' : 'attachment'),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) { return workspaceApiError(error, 'client-materials/download'); }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ materialId: string }> }): Promise<NextResponse> {
  try {
    const { materialId } = await context.params;
    const { db, material, userId, canDelete } = await loadMaterial(request, materialId);
    if (!canDelete) throw new WorkspaceError('Agency tool management is required.', 403);
    const origin = request.headers.get('origin');
    if (!origin || request.headers.get('sec-fetch-site') === 'cross-site' || new URL(origin).origin !== request.nextUrl.origin) {
      throw new WorkspaceError('Remove files from the CRM.', 403);
    }
    const removed = await db.storage.from('client-materials').remove([material.storage_path]);
    if (removed.error) throw new WorkspaceError('Client material removal failed. Retry.', 503);
    const archived = await db.from('client_materials').update({
      active: false, updated_at: new Date().toISOString(),
    }).eq('id', materialId);
    if (archived.error) {
      console.error('[client-materials/archive]', userId, archived.error.code);
      throw databaseError(archived.error);
    }
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'client-materials/delete'); }
}
