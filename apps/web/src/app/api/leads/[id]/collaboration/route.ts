import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../../lib/api-auth';
import { canAssignOpenLeads } from '../../../../../lib/open-lead-access';
import { WorkspaceError } from '../../../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../../../lib/supabase-server';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../../lib/workspace-api';
import { isUuid } from '../../../../../lib/workspace-validation';

type Context = { params: Promise<{ id: string }> };

async function prepare(request: NextRequest, context: Context) {
  const session = await getApiSession(request);
  if (session.error) return { error: session.error } as const;
  if (!canAssignOpenLeads(session.teamAccess)) {
    return { error: NextResponse.json({ message: 'Open lead assignment permission is required.' }, { status: 403 }) } as const;
  }
  const { id } = await context.params;
  if (!isUuid(id)) return { error: NextResponse.json({ message: 'Choose a valid lead.' }, { status: 400 }) } as const;
  const db = getSupabaseServerClient();
  if (!db) return { error: NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 }) } as const;
  return { db, session, id } as const;
}

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  const prepared = await prepare(request, context);
  if (prepared.error) return prepared.error;
  try {
    const { data, error } = await prepared.db.rpc('open_lead_collaboration', {
      p_actor: prepared.session.user.id, p_lead: prepared.id,
    });
    if (error) throw databaseError(error);
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'open-lead-collaboration/get'); }
}

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  const prepared = await prepare(request, context);
  if (prepared.error) return prepared.error;
  try {
    const body = await workspaceBody(request);
    if (!isUuid(body.user_id) || !Number.isSafeInteger(body.revision) || Number(body.revision) < 1) {
      throw new WorkspaceError('Choose an active agent and refresh the lead before assigning.', 400);
    }
    const { data, error } = await prepared.db.rpc('assign_open_lead', {
      p_actor: prepared.session.user.id, p_lead: prepared.id, p_user: body.user_id, p_revision: body.revision,
    });
    if (error) throw databaseError(error);
    return NextResponse.json({ revision: data });
  } catch (error) { return workspaceApiError(error, 'open-lead-collaboration/post'); }
}
