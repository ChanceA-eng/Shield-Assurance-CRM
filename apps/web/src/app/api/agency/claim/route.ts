import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { activeAgencyMember, agencyEnabled } from '../../../../lib/agency-membership';
import { WorkspaceError } from '../../../../lib/record-scope';
import { requireTeamPermission } from '../../../../lib/team-request-access';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { isUuid } from '../../../../lib/workspace-validation';

// Any active member who can see the whole book may take an unassigned record.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected. Contact your administrator.' }, { status: 503 });
  try {
    if (!agencyEnabled()) throw new WorkspaceError('Per-agent record assignment is not enabled.', 503);
    const body = await workspaceBody(request);
    const type = body.record_type;
    if ((type !== 'client' && type !== 'lead') || !isUuid(body.record_id)) throw new WorkspaceError('Choose a valid record to claim.', 400);
    requireTeamPermission(session.teamAccess, type === 'client' ? 'accounts.view' : 'leads.view', 'agency');
    requireTeamPermission(session.teamAccess, type === 'client' ? 'accounts.edit' : 'leads.edit', 'assigned');
    await activeAgencyMember(db, session.user.id);
    const claimed = await db.rpc('claim_agency_record', { p_actor: session.user.id, p_type: type, p_record: body.record_id });
    if (claimed.error?.code === '23505') throw new WorkspaceError('Someone else already claimed this record, or it is no longer available.', 409);
    if (claimed.error) throw databaseError(claimed.error);
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'agency/claim'); }
}
