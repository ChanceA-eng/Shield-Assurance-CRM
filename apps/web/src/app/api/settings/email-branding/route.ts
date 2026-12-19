import { NextRequest, NextResponse } from 'next/server';
import { parseEmailDesign, type EmailDesign } from '@crm/shared';
import { getApiSession } from '../../../../lib/api-auth';
import { readEmailBranding } from '../../../../lib/email-branding';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';
import { requireTeamPermission } from '../../../../lib/team-request-access';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'agency.manage');
    return NextResponse.json({ design: await readEmailBranding(db) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (failure) { return workspaceApiError(failure, 'settings/email-branding'); }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    requireTeamPermission(session.teamAccess, 'agency.manage');
    const body = await workspaceBody(request);
    if (Object.keys(body).some((key) => key !== 'design')) throw new WorkspaceError('Only agency email branding can be saved.', 400);
    let design: EmailDesign | null = null;
    if (body.design !== null) {
      try { design = parseEmailDesign(body.design) ?? null; }
      catch (failure) { throw new WorkspaceError(failure instanceof Error ? failure.message : 'Choose a valid email banner.', 400); }
    }
    if (body.design !== null && !design) throw new WorkspaceError('Choose a valid email banner.', 400);
    if (design && !design.image_url) throw new WorkspaceError('Upload a banner image before saving.', 400);
    if (JSON.stringify(design).length > 24000) throw new WorkspaceError('Simplify the email banner.', 400);
    const saved = await db.rpc('save_email_brand', { p_actor: session.user.id, p_design: design });
    if (saved.error) throw databaseError(saved.error);
    return NextResponse.json({ design, message: design ? 'Agency email banner saved.' : 'Agency email banner removed.' });
  } catch (failure) { return workspaceApiError(failure, 'settings/email-branding'); }
}
