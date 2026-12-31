import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { accountMembership } from '../../../../lib/agency-access';
import { WorkspaceError } from '../../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { databaseError, workspaceApiError } from '../../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../../lib/workspace-validation';
import { hasTeamPermission } from '../../../../lib/team-request-access';

function disposition(fileName: string, mode: 'attachment' | 'inline'): string {
  const ascii = fileName.replace(/[^\x20-\x7e]+/g, '_').replace(/["\\]/g, '_') || 'welcome-packet';
  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function loadMaterial(request: NextRequest, materialId: string): Promise<{
  db: NonNullable<ReturnType<typeof getSupabaseServerClient>>;
  material: { storage_path: string; file_name: string; content_type: string; file_size: number };
  canDelete: boolean;
}> {
  const session = await getApiSession(request);
  if (session.error) throw new WorkspaceError('Unauthorized.', 401);
  if (!isUuid(materialId)) throw new WorkspaceError('Choose a valid Welcome Packet.', 400);
  const db = getSupabaseServerClient();
  if (!db) throw new WorkspaceError('Welcome Packets are unavailable.', 503);
  const result = await db.from('client_materials')
    .select('storage_path,file_name,content_type,file_size').eq('id', materialId).eq('active', true).maybeSingle();
  if (result.error) throw databaseError(result.error);
  if (!isRecord(result.data) || typeof result.data.storage_path !== 'string' || typeof result.data.file_name !== 'string'
    || typeof result.data.content_type !== 'string' || typeof result.data.file_size !== 'number') {
    throw new WorkspaceError('Welcome Packet not found.', 404);
  }
  const member = await accountMembership(db, session.user.id);
  const canDelete = Boolean(member?.active && (member.role === 'owner' || member.role === 'admin'
    || hasTeamPermission(session.teamAccess, 'agency.manage')
    || hasTeamPermission(session.teamAccess, 'integrations.manage')));
  return {
    db, material: result.data as { storage_path: string; file_name: string; content_type: string; file_size: number },
    canDelete,
  };
}

export async function GET(request: NextRequest, context: { params: Promise<{ materialId: string }> }): Promise<NextResponse> {
  try {
    const { materialId } = await context.params;
    const { db, material } = await loadMaterial(request, materialId);
    const stored = await db.storage.from('client-materials').download(material.storage_path);
    if (stored.error || !stored.data) throw new WorkspaceError('Welcome Packet download is unavailable. Retry.', 503);
    const bytes = await stored.data.arrayBuffer();
    const inline = request.nextUrl.searchParams.get('disposition') === 'inline';
    return new NextResponse(bytes, { headers: {
      'Content-Type': material.content_type, 'Content-Length': String(bytes.byteLength),
      'Content-Disposition': disposition(material.file_name, inline ? 'inline' : 'attachment'),
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) { return workspaceApiError(error, 'welcome-packets/download'); }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ materialId: string }> }): Promise<NextResponse> {
  try {
    const { materialId } = await context.params;
    const { db, material, canDelete } = await loadMaterial(request, materialId);
    if (!canDelete) throw new WorkspaceError('Agency tool management is required.', 403);
    const origin = request.headers.get('origin');
    if (!origin || request.headers.get('sec-fetch-site') === 'cross-site' || new URL(origin).origin !== request.nextUrl.origin) {
      throw new WorkspaceError('Remove files from the CRM.', 403);
    }
    const removed = await db.storage.from('client-materials').remove([material.storage_path]);
    if (removed.error) throw new WorkspaceError('Welcome Packet removal failed. Retry.', 503);
    const archived = await db.from('client_materials').update({ active: false, updated_at: new Date().toISOString() }).eq('id', materialId);
    if (archived.error) throw databaseError(archived.error);
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'welcome-packets/delete'); }
}
