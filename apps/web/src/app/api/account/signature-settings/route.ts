import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { getAgentEmailSender, getAgentSignatureFields, getAgentSignatureTemplate } from '../../../../lib/agent-email-sender';
import { readSharedSignature, readSignaturePreferences } from '../../../../lib/shared-signature';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';

const preview = { allowUnsavedProfile: true };
export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    if (request.nextUrl.searchParams.get('source') === 'fields') {
      return NextResponse.json({ fields: await getAgentSignatureFields(db, session.user.id, preview) }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    if (request.nextUrl.searchParams.get('source') === 'template') {
      return NextResponse.json(await getAgentSignatureTemplate(db, session.user.id, preview), { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const [shared, preferences] = await Promise.all([
      readSharedSignature(db), readSignaturePreferences(db, session.user.id),
    ]);
    if (request.nextUrl.searchParams.get('source') === 'agency') {
      return NextResponse.json({ sharedAvailable: Boolean(shared), preferences, fallbackName: '', fallbackRole: '', signature: shared?.body ?? '', signatureRows: shared?.rows },
        { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const sender = await getAgentEmailSender(db, session.user.id, preview);
    return NextResponse.json({ sharedAvailable: Boolean(shared), preferences,
      fallbackName: sender.name, fallbackRole: sender.role,
      signature: sender.signature, signatureDocument: sender.signatureDocument, signatureRows: sender.signatureRows },
    { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'account/signature-settings'); }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const value = await workspaceBody(request);
    if (Object.keys(value).some((key) => !['use_personal', 'display_name', 'job_title'].includes(key))
      || typeof value.use_personal !== 'boolean'
      || typeof value.display_name !== 'string' || value.display_name.length > 120
      || typeof value.job_title !== 'string' || value.job_title.length > 120) {
      throw new WorkspaceError('Enter a name and role of up to 120 characters.', 400);
    }
    if (value.use_personal && (typeof session.user.user_metadata.signature !== 'string' || !session.user.user_metadata.signature.trim())) {
      throw new WorkspaceError('Save a personal signature before selecting it.', 400);
    }
    const { error } = await db.from('email_signature_preferences').upsert({
      user_id: session.user.id, use_personal: value.use_personal,
      display_name: value.display_name.trim(), job_title: value.job_title.trim(),
    }, { onConflict: 'user_id' });
    if (error) throw databaseError(error);
    return NextResponse.json({ message: 'Signature settings saved.' });
  } catch (error) { return workspaceApiError(error, 'account/signature-settings'); }
}
