import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { requireTeamPermission } from '../../../../lib/team-request-access';
import { readSharedSignature, validateSharedSignature } from '../../../../lib/shared-signature';
import { workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'agency.manage');
    return NextResponse.json({ signature: await readSharedSignature(db) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'agency-signature/read'); }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'agency.manage');
    const payload = await workspaceBody(request);
    if (Object.keys(payload).some((key) => !['body', 'rows', 'revision'].includes(key))
      || !Number.isInteger(payload.revision) || typeof payload.revision !== 'number' || payload.revision < 0) {
      throw new WorkspaceError('Reload the signature before saving.', 400);
    }
    const value = validateSharedSignature(payload.body, payload.rows);
    const result = await db.rpc('save_agency_email_signature', {
      p_actor: session.user.id, p_body: value.body, p_rows: value.rows, p_revision: payload.revision,
    });
    if (result.error) {
      if (result.error.code === '40001') throw new WorkspaceError('The agency signature changed. Reload before saving.', 409);
      throw new WorkspaceError('The agency signature could not be saved.', 503);
    }
    return NextResponse.json({ signature: { ...value, revision: result.data } });
  } catch (error) { return workspaceApiError(error, 'agency-signature/save'); }
}
