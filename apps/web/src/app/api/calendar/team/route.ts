import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is unavailable.', 503);
    const result = await db.rpc('calendar_team', { p_actor: session.user.id });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ current_user_id: session.user.id, agents: result.data }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) { return workspaceApiError(error, 'calendar/team'); }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => key !== 'color') || typeof body.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(body.color)) {
      throw new WorkspaceError('Choose a valid calendar color.', 400);
    }
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is unavailable.', 503);
    const result = await db.rpc('set_calendar_color', { p_actor: session.user.id, p_color: body.color.toLowerCase() });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ ok: true });
  } catch (error) { return workspaceApiError(error, 'calendar/color'); }
}
