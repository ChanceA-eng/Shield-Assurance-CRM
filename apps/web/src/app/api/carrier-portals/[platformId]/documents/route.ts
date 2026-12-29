import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { accountMembership } from '../../../../../lib/agency-access';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { hasTeamPermission } from '../../../../../lib/team-request-access';
import { databaseError, workspaceApiError } from '../../../../../lib/workspace-api';
import { isUuid } from '../../../../../lib/workspace-validation';

const bucket = 'carrier-documents';
const allowedTypes = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const reply = (data: unknown, status = 200): NextResponse =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request: NextRequest, context: { params: Promise<{ platformId: string }> }): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return reply({ message: 'Carrier document upload is unavailable.' }, 503);
  try {
    const { platformId } = await context.params;
    if (!isUuid(platformId)) throw new WorkspaceError('Choose a valid carrier.', 400);
    const member = await accountMembership(db, session.user.id);
    if (!member?.active || !(member.role === 'owner' || member.role === 'admin'
      || hasTeamPermission(session.teamAccess, 'integrations.manage'))) {
      throw new WorkspaceError('Carrier management is required.', 403);
    }
    const origin = request.headers.get('origin');
    if (!origin || request.headers.get('sec-fetch-site') === 'cross-site' || new URL(origin).origin !== request.nextUrl.origin) {
      throw new WorkspaceError('Upload files from the CRM.', 403);
    }
    const platform = await db.from('carrier_platforms').select('id').eq('id', platformId).maybeSingle();
    if (platform.error) throw databaseError(platform.error);
    if (!platform.data) throw new WorkspaceError('Carrier not found.', 404);
    const form = await request.formData();
    const value = form.get('file');
    if (!(value instanceof File)) throw new WorkspaceError('Choose a file to upload.', 400);
    if (value.size < 1 || value.size > 26_214_400 || !allowedTypes.has(value.type)) {
      throw new WorkspaceError('Upload a PDF, Word, image, or text file up to 25 MB.', 415);
    }
    const fileName = value.name.trim();
    if (!fileName || fileName.length > 255 || /[/\\\0]/.test(fileName)) throw new WorkspaceError('Choose a valid file name.', 400);
    const id = randomUUID();
    const path = `${platformId}/${id}`;
    const uploaded = await db.storage.from(bucket).upload(path, value, { contentType: value.type, upsert: false });
    if (uploaded.error) throw new WorkspaceError('Carrier document upload failed. Retry.', 503);
    const inserted = await db.from('carrier_platform_documents').insert({
      id, platform_id: platformId, file_name: fileName, storage_path: path,
      content_type: value.type, file_size: value.size, uploaded_by: session.user.id,
    });
    if (inserted.error) {
      await db.storage.from(bucket).remove([path]);
      throw databaseError(inserted.error);
    }
    return reply({ id, file_name: fileName, content_type: value.type, file_size: value.size, created_at: new Date().toISOString() }, 201);
  } catch (error) { return workspaceApiError(error, 'carrier-portals/document-upload'); }
}
