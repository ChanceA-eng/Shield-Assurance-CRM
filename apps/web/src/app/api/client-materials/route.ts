import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../lib/api-auth';
import { accountMembership } from '../../../lib/agency-access';
import { WorkspaceError } from '../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { hasTeamPermission } from '../../../lib/team-request-access';
import { databaseError, workspaceApiError } from '../../../lib/workspace-api';

const bucket = 'client-materials';
const categories = new Set(['welcome', 'claims', 'billing', 'safety', 'general']);
const allowedTypes = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const reply = (data: unknown, status = 200): NextResponse =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

export const runtime = 'nodejs';

export interface ClientMaterial {
  id: string;
  title: string;
  category: string;
  description: string | null;
  file_name: string;
  content_type: string;
  file_size: number;
  created_at: string | null;
  url: string;
  builtin: boolean;
}

async function canManage(
  db: NonNullable<ReturnType<typeof getSupabaseServerClient>>,
  actor: string,
  access: Parameters<typeof hasTeamPermission>[0],
): Promise<boolean> {
  const member = await accountMembership(db, actor);
  return Boolean(member?.active && (member.role === 'owner' || member.role === 'admin'
    || hasTeamPermission(access, 'agency.manage') || hasTeamPermission(access, 'integrations.manage')));
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return reply({ message: 'Client materials are unavailable.' }, 503);
  try {
    const manager = await canManage(db, session.user.id, session.teamAccess);
    const result = await db.from('client_materials')
      .select('id,title,category,description,file_name,content_type,file_size,created_at')
      .eq('active', true).order('category').order('created_at', { ascending: false });
    if (result.error) throw databaseError(result.error);
    const stored: ClientMaterial[] = (result.data ?? []).map((item) => ({
      ...item,
      url: `/api/client-materials/${item.id}`,
      builtin: false,
    }));
    const builtin: ClientMaterial = {
      id: 'builtin-accident-guide',
      title: 'In-Case-of-Accident Guide',
      category: 'claims',
      description: 'Two-sided glovebox guide with accident steps and an information log.',
      file_name: 'In-case-of-Accident_guide.pdf',
      content_type: 'application/pdf',
      file_size: 0,
      created_at: null,
      url: '/client-materials/In-case-of-Accident_guide.pdf',
      builtin: true,
    };
    return reply({ manager, materials: [builtin, ...stored] });
  } catch (error) { return workspaceApiError(error, 'client-materials/list'); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return reply({ message: 'Client material upload is unavailable.' }, 503);
  try {
    if (!await canManage(db, session.user.id, session.teamAccess)) {
      throw new WorkspaceError('Agency tool management is required.', 403);
    }
    const origin = request.headers.get('origin');
    if (!origin || request.headers.get('sec-fetch-site') === 'cross-site' || new URL(origin).origin !== request.nextUrl.origin) {
      throw new WorkspaceError('Upload files from the CRM.', 403);
    }
    const form = await request.formData();
    const file = form.get('file');
    const title = form.get('title');
    const category = form.get('category');
    const description = form.get('description');
    if (!(file instanceof File) || typeof title !== 'string' || typeof category !== 'string'
      || !(description === null || typeof description === 'string')) {
      throw new WorkspaceError('Choose a file and enter its title and category.', 400);
    }
    const cleanTitle = title.trim();
    const cleanDescription = description?.trim() || null;
    if (!cleanTitle || cleanTitle.length > 160 || !categories.has(category)
      || (cleanDescription && cleanDescription.length > 500)) {
      throw new WorkspaceError('Check the title, category, and description.', 400);
    }
    if (file.size < 1 || file.size > 26_214_400 || !allowedTypes.has(file.type)) {
      throw new WorkspaceError('Upload a PDF, Office, image, or text file up to 25 MB.', 415);
    }
    const fileName = file.name.trim();
    if (!fileName || fileName.length > 255 || /[/\\\0]/.test(fileName)) {
      throw new WorkspaceError('Choose a valid file name.', 400);
    }
    const id = randomUUID();
    const path = `${id}/${fileName}`;
    const uploaded = await db.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
    if (uploaded.error) throw new WorkspaceError('Client material upload failed. Retry.', 503);
    const inserted = await db.from('client_materials').insert({
      id, title: cleanTitle, category, description: cleanDescription, file_name: fileName,
      storage_path: path, content_type: file.type, file_size: file.size, uploaded_by: session.user.id,
    }).select('id,title,category,description,file_name,content_type,file_size,created_at').single();
    if (inserted.error) {
      await db.storage.from(bucket).remove([path]);
      throw databaseError(inserted.error);
    }
    return reply({ ...inserted.data, url: `/api/client-materials/${id}`, builtin: false }, 201);
  } catch (error) { return workspaceApiError(error, 'client-materials/upload'); }
}
