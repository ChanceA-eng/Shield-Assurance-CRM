import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { activeAgencyMember } from '../../../../lib/agency-membership';
import { requireTeamPermission } from '../../../../lib/team-request-access';
import { parseAgencyInformation, readAgencyInformation } from '../../../../lib/agency-information';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';

async function authorize(db: NonNullable<ReturnType<typeof getSupabaseServerClient>>, actor: string, access: Parameters<typeof requireTeamPermission>[0]): Promise<void> {
  requireTeamPermission(access, 'agency.manage');
  const member = await activeAgencyMember(db, actor);
  if (member.role !== 'owner' && member.role !== 'admin') throw new WorkspaceError('Only an agency owner or administrator can manage agency information.', 403);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    await authorize(db, session.user.id, session.teamAccess);
    return NextResponse.json(await readAgencyInformation(db), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'agency-information/read'); }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    await authorize(db, session.user.id, session.teamAccess);
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => !['details', 'revision'].includes(key))
      || typeof body.revision !== 'number' || !Number.isSafeInteger(body.revision) || body.revision < 0 || body.revision >= 2147483647) {
      throw new WorkspaceError('Reload agency information before saving.', 400);
    }
    const details = parseAgencyInformation(body.details);
    const result = await db.rpc('save_agency_information', { p_actor: session.user.id, p_details: details, p_revision: body.revision });
    if (result.error) {
      if (result.error.code === '40001') throw new WorkspaceError('Agency information changed. Reload before saving.', 409);
      throw databaseError(result.error);
    }
    return NextResponse.json({ details, revision: result.data });
  } catch (error) { return workspaceApiError(error, 'agency-information/save'); }
}
