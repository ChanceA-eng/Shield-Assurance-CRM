import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { isAssignedTo } from '../../../../../lib/record-owners';
import { isUuid } from '../../../../../lib/workspace-validation';
import { requireTeamPermission } from '../../../../../lib/team-request-access';
import { staffRecordScope } from '../../../../../lib/staff-records';

type Context = { params: Promise<{ id: string }> };

async function access(request: NextRequest, context: Context, edit: boolean) {
  const session = await getApiSession(request);
  if (session.error) throw new WorkspaceError('Sign in before managing lead tags.', 401);
  requireTeamPermission(session.teamAccess, 'leads.view', 'assigned');
  if (edit) requireTeamPermission(session.teamAccess, 'leads.edit', 'assigned');
  const { id } = await context.params;
  if (!isUuid(id)) throw new WorkspaceError('Choose a valid lead.', 400);
  const db = getSupabaseServerClient();
  if (!db) throw new WorkspaceError('The CRM database is not connected.', 503);
  const lead = await db.from('leads').select('id,agent_user_id,csr_user_id').eq('id', id).maybeSingle();
  if (lead.error) throw databaseError(lead.error);
  const viewScope = session.teamAccess?.mode === 'legacy' ? 'agency' : staffRecordScope(session.teamAccess, 'leads');
  const editScope = session.teamAccess?.mode === 'legacy' ? 'agency' : session.teamAccess?.grants['leads.edit'];
  if (!lead.data || !viewScope || (viewScope === 'assigned' && !isAssignedTo(lead.data, session.user.id))
    || (edit && editScope === 'assigned' && !isAssignedTo(lead.data, session.user.id))) {
    throw new WorkspaceError('Lead not found or unavailable.', 404);
  }
  return { db, id };
}

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const { db, id } = await access(request, context, false);
    const tags = await db.from('lead_tags').select('id,tag').eq('lead_id', id).order('tag').limit(200);
    if (tags.error) throw databaseError(tags.error);
    return NextResponse.json(tags.data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'lead-tags/read'); }
}

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const { db, id } = await access(request, context, true);
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => key !== 'tag') || typeof body.tag !== 'string'
      || !body.tag.trim() || body.tag.trim().length > 100) throw new WorkspaceError('Enter a tag of 1-100 characters.', 400);
    const saved = await db.from('lead_tags').upsert({ lead_id: id, tag: body.tag.trim() }, { onConflict: 'lead_id,tag' })
      .select('id,tag').single();
    if (saved.error) throw databaseError(saved.error);
    return NextResponse.json(saved.data);
  } catch (error) { return workspaceApiError(error, 'lead-tags/save'); }
}

export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  try {
    const { db, id } = await access(request, context, true);
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => key !== 'id') || !isUuid(body.id)) throw new WorkspaceError('Choose a valid tag.', 400);
    const deleted = await db.from('lead_tags').delete().eq('lead_id', id).eq('id', body.id).select('id').maybeSingle();
    if (deleted.error) throw databaseError(deleted.error);
    if (!deleted.data) throw new WorkspaceError('Tag not found.', 404);
    return NextResponse.json({ ok: true });
  } catch (error) { return workspaceApiError(error, 'lead-tags/delete'); }
}
