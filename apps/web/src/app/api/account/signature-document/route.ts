import { NextRequest, NextResponse } from 'next/server';
import { isEmailDesignUrl } from '@crm/shared';
import { getApiSession } from '../../../../lib/api-auth';
import { WorkspaceError } from '../../../../lib/record-scope';
import { readSocialUploadForm } from '../../../../lib/social-image';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { workspaceApiError } from '../../../../lib/workspace-api';

export const runtime = 'nodejs';
const bucketName = 'email-documents';
const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  if (['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') ?? '')) {
    return NextResponse.json({ message: 'Upload the document from your signature.' }, { status: 403 });
  }
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'Document storage is not connected.' }, { status: 503 });

  try {
    const form = await readSocialUploadForm(request);
    const file = form.get('file');
    if ([...form.keys()].length !== 1 || !(file instanceof File)) throw new WorkspaceError('Choose one PDF.', 400);
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_BYTES) throw new WorkspaceError('Choose a PDF up to 4 MB.', 413);
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new WorkspaceError('Choose a valid PDF.', 400);
    const bucket = db.storage.from(bucketName);
    const path = `${crypto.randomUUID()}.pdf`;
    const { data: { publicUrl } } = bucket.getPublicUrl(path);
    if (!isEmailDesignUrl(publicUrl)) throw new WorkspaceError('Document storage needs a public HTTPS address.', 503);
    const { error } = await bucket.upload(path, bytes, { contentType: 'application/pdf', cacheControl: '31536000', upsert: false });
    if (error) {
      console.error('[signature-document]', error);
      throw new WorkspaceError('The PDF could not be uploaded. Run the latest database migration or contact your administrator.', 503);
    }
    return NextResponse.json({ document_url: publicUrl }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'signature-document');
  }
}
