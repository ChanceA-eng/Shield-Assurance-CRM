import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { sharedAppointment } from '../../../../../lib/appointment-lifecycle';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { databaseError, workspaceApiError } from '../../../../../lib/workspace-api';

export async function GET(request: NextRequest, context: { params: Promise<{ eventId: string }> }): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('The CRM database is unavailable.', 503);
    const { eventId } = await context.params;
    await sharedAppointment(db, session.user.id, eventId);
    const result = await db.rpc('calendar_change_history', { p_actor: session.user.id, p_event: eventId });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'calendar/history'); }
}
