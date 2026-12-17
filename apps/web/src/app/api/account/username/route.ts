import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { reauthenticate } from '../../../../lib/account-security';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Account security is unavailable.', 503);
    const result = await db.from('agency_members').select('username').eq('user_id', session.user.id).maybeSingle<{ username: string | null }>();
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ username: result.data?.username ?? '' }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'account/username'); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Account security is unavailable.', 503);
    const body = await workspaceBody(request);
    if (typeof body.username !== 'string') throw new WorkspaceError('Enter a username.', 400);
    await reauthenticate(db, session.user, body.current_password);
    const saved = await db.rpc('set_member_username', { p_actor: session.user.id, p_username: body.username });
    if (saved.error?.code === '23505') throw new WorkspaceError('That username is taken.', 409);
    if (saved.error?.code === '22023') throw new WorkspaceError('Use 3-30 letters, numbers, dots, dashes or underscores.', 400);
    if (saved.error) throw databaseError(saved.error);
    return NextResponse.json({ message: 'Username saved.', username: saved.data });
  } catch (error) { return workspaceApiError(error, 'account/username'); }
}
