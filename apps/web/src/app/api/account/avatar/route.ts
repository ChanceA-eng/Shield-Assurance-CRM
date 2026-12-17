import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { validAvatar } from '../../../../lib/avatars';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Profile pictures are unavailable.', 503);
    const result = await db.rpc('read_member_avatar', { p_actor: session.user.id });
    if (result.error) throw databaseError(result.error);
    const avatar = (result.data ?? {}) as { kind?: string | null; value?: string | null };
    return NextResponse.json({ kind: avatar.kind ?? null, value: avatar.value ?? null }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'account/avatar'); }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Profile pictures are unavailable.', 503);
    const body = await workspaceBody(request);
    if (!validAvatar(body.kind, body.value)) throw new WorkspaceError('Choose an avatar or upload a smaller JPEG image.', 400);
    const saved = await db.rpc('set_member_avatar', { p_actor: session.user.id, p_kind: body.kind, p_value: body.value });
    if (saved.error?.code === '22023') throw new WorkspaceError('Choose an avatar or upload a smaller JPEG image.', 400);
    if (saved.error) throw databaseError(saved.error);
    return NextResponse.json({ message: 'Profile picture saved.', kind: body.kind, value: body.value });
  } catch (error) { return workspaceApiError(error, 'account/avatar'); }
}
