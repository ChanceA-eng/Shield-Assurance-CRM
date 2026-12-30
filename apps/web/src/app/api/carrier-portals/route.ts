import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../lib/api-auth';
import { accountMembership } from '../../../lib/agency-access';
import {
  CARRIER_CATEGORIES, visibleCarrierPlatforms,
  type CarrierAudience, type CarrierCategory, type CarrierPlatformDocument, type CarrierProducerCode,
} from '../../../lib/carrier-portals';
import { WorkspaceError } from '../../../lib/record-scope';
import { getSupabaseServerClient } from '../../../lib/supabase-server';
import { hasTeamPermission, type RequestAccess } from '../../../lib/team-request-access';
import { databaseError, workspaceApiError, workspaceBody, assertSameOriginJson } from '../../../lib/workspace-api';
import { isRecord, isUuid } from '../../../lib/workspace-validation';

interface PlatformRow {
  id: string; name: string; slug: string; aliases: string[]; audience: CarrierAudience; category: CarrierCategory; portal_url: string; logo_url: string | null;
  description: string | null; lines_of_business: string[]; states: string[]; agency_code: string | null;
  support_name: string | null; support_email: string | null; support_phone: string | null;
  active: boolean; default_pinned: boolean; sort_order: number;
}

const reply = (data: unknown, status = 200): NextResponse =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const validCategory = new Set<string>(CARRIER_CATEGORIES.map(([id]) => id));

async function canManage(db: NonNullable<ReturnType<typeof getSupabaseServerClient>>, actor: string, access: RequestAccess | undefined): Promise<boolean> {
  const member = await accountMembership(db, actor);
  return Boolean(member?.active && (member.role === 'owner' || member.role === 'admin'
    || hasTeamPermission(access, 'integrations.manage')));
}

function text(value: unknown, label: string, maximum: number, required = false): string | null {
  if (value === undefined || value === null || value === '') return required ? (() => { throw new WorkspaceError(`${label} is required.`, 400); })() : null;
  if (typeof value !== 'string') throw new WorkspaceError(`${label} is invalid.`, 400);
  const clean = value.trim();
  if (clean.length > maximum || required && !clean) throw new WorkspaceError(`${label} is invalid.`, 400);
  return clean;
}

function list(value: unknown, label: string, maximum: number): string[] {
  if (!Array.isArray(value)) throw new WorkspaceError(`${label} must be a list.`, 400);
  const clean = value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  if (clean.length !== value.length || clean.length > maximum || clean.some((item) => item.length > 80)) {
    throw new WorkspaceError(`${label} contains an invalid value.`, 400);
  }
  return [...new Set(clean)];
}

function validUrl(value: unknown, label: string, required = true): string | null {
  const clean = text(value, label, 2048, required);
  if (clean === null) return null;
  try {
    const url = new URL(clean);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid');
  } catch { throw new WorkspaceError(`${label} must be a valid web address.`, 400); }
  return clean;
}

function parseCodes(value: unknown): CarrierProducerCode[] {
  if (!Array.isArray(value)) throw new WorkspaceError('Producer codes must be a list.', 400);
  return value.map((entry) => {
    if (!isRecord(entry) || !isUuid(entry.member_id)) throw new WorkspaceError('Choose a valid team member for each producer code.', 400);
    const code = text(entry.code, 'Producer code', 120, true);
    const state = text(entry.state, 'Producer state', 2) ?? '';
    const line = text(entry.line_of_business, 'Producer line of business', 80) ?? '';
    if (state && !/^[A-Za-z]{2}$/.test(state)) throw new WorkspaceError('Producer state must use a two-letter code.', 400);
    return { member_id: entry.member_id, code: code as string, state: state.toUpperCase(), line_of_business: line };
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return reply({ message: 'Carrier portals are unavailable.' }, 503);
  try {
    const manager = await canManage(db, session.user.id, session.teamAccess);
    const [platforms, pins, codes, documents, members] = await Promise.all([
      db.from('carrier_platforms').select('id,name,slug,aliases,audience,category,portal_url,logo_url,description,lines_of_business,states,agency_code,support_name,support_email,support_phone,active,default_pinned,sort_order')
        .order('sort_order').order('name'),
      db.from('carrier_platform_pins').select('platform_id,pinned').eq('member_id', session.user.id),
      manager ? db.from('carrier_producer_codes').select('platform_id,member_id,state,line_of_business,code')
        : db.from('carrier_producer_codes').select('platform_id,member_id,state,line_of_business,code').eq('member_id', session.user.id),
      manager ? db.from('carrier_platform_documents').select('id,platform_id,file_name,content_type,file_size,created_at')
        .order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
      manager ? db.from('agency_members').select('user_id,team_name,email').eq('active', true).order('team_name')
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (platforms.error) throw databaseError(platforms.error);
    if (pins.error) throw databaseError(pins.error);
    if (codes.error) throw databaseError(codes.error);
    if (documents.error) throw databaseError(documents.error);
    if (members.error) throw databaseError(members.error);
    const pinRows = (pins.data ?? []) as unknown as Array<{ platform_id: string; pinned: boolean }>;
    const codeRows = (codes.data ?? []) as unknown as Array<CarrierProducerCode & { platform_id: string }>;
    const documentRows = (documents.data ?? []) as unknown as Array<CarrierPlatformDocument & { platform_id: string }>;
    const items = (platforms.data ?? []) as unknown as PlatformRow[];
    const memberRows = (members.data ?? []) as unknown as Array<{ user_id: string; team_name: string | null; email: string }>;
    return reply({ manager, viewer_id: session.user.id,
      members: memberRows.map((member) => ({ user_id: member.user_id, name: member.team_name ?? member.email })),
      platforms: visibleCarrierPlatforms(items, manager).map((item) => {
      const override = pinRows.find((pin) => pin.platform_id === item.id);
      return {
        ...item,
        pinned: override?.pinned ?? item.default_pinned,
        producer_codes: codeRows.filter((code) => code.platform_id === item.id)
          .map(({ member_id, state, line_of_business, code }) => ({ member_id, state, line_of_business, code })),
        documents: documentRows.filter((document) => document.platform_id === item.id)
          .map(({ id, file_name, content_type, file_size, created_at }) => ({ id, file_name, content_type, file_size, created_at })),
      };
    }) });
  } catch (error) { return workspaceApiError(error, 'carrier-portals/list'); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return reply({ message: 'Carrier settings are unavailable.' }, 503);
  try {
    assertSameOriginJson(request);
    const body = await workspaceBody(request);
    if (body.action === 'pin') {
      if (!isUuid(body.platform_id) || typeof body.pinned !== 'boolean') throw new WorkspaceError('Choose a valid carrier favorite.', 400);
      const pinned = await db.from('carrier_platform_pins').upsert({
        platform_id: body.platform_id, member_id: session.user.id, pinned: body.pinned, updated_at: new Date().toISOString(),
      });
      if (pinned.error) throw databaseError(pinned.error);
      return reply({ ok: true });
    }
    if (!await canManage(db, session.user.id, session.teamAccess)) throw new WorkspaceError('Carrier management is required.', 403);
    if (body.action === 'delete') {
      if (!isUuid(body.platform_id)) throw new WorkspaceError('Choose a valid carrier.', 400);
      const documents = await db.from('carrier_platform_documents').select('storage_path').eq('platform_id', body.platform_id);
      if (documents.error) throw databaseError(documents.error);
      const paths = (documents.data ?? []).map((item: { storage_path: string }) => item.storage_path);
      if (paths.length) {
        const removed = await db.storage.from('carrier-documents').remove(paths);
        if (removed.error) throw new WorkspaceError('Carrier files could not be removed. Retry.', 503);
      }
      const deleted = await db.from('carrier_platforms').delete().eq('id', body.platform_id);
      if (deleted.error) throw databaseError(deleted.error);
      return reply({ ok: true });
    }
    const name = text(body.name, 'Name', 120, true) as string;
    const category = typeof body.category === 'string' && validCategory.has(body.category) ? body.category as CarrierCategory : null;
    if (!category) throw new WorkspaceError('Choose a valid platform category.', 400);
    const portalUrl = validUrl(body.portal_url, 'Portal URL') as string;
    const logoUrl = validUrl(body.logo_url, 'Logo URL', false);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 120);
    const inputId = body.id === undefined || body.id === null || body.id === '' ? null : body.id;
    if (inputId !== null && !isUuid(inputId)) throw new WorkspaceError('Choose a valid carrier.', 400);
    const id = inputId;
    if (!slug) throw new WorkspaceError('Choose a carrier name with letters or numbers.', 400);
    const audience: CarrierAudience | null = body.audience === undefined || body.audience === 'staff' ? 'staff'
      : body.audience === 'managers' ? 'managers' : null;
    if (!audience) throw new WorkspaceError('Choose who can see this platform.', 400);
    const producerCodes = parseCodes(body.producer_codes);
    const record = {
      name, slug, category, audience, aliases: body.aliases === undefined ? [] : list(body.aliases, 'Other names', 20),
      portal_url: portalUrl, logo_url: logoUrl, description: text(body.description, 'Description', 500),
      lines_of_business: list(body.lines_of_business, 'Lines of business', 30),
      states: list(body.states, 'States', 60).map((state) => state.toUpperCase()),
      agency_code: text(body.agency_code, 'Agency code', 120),
      support_name: text(body.support_name, 'Support name', 120),
      support_email: text(body.support_email, 'Support email', 254),
      support_phone: text(body.support_phone, 'Support phone', 60),
      active: body.active === true, default_pinned: body.default_pinned === true,
      sort_order: typeof body.sort_order === 'number' && Number.isInteger(body.sort_order) && body.sort_order >= 0 && body.sort_order <= 10000 ? body.sort_order : 0,
      updated_by: session.user.id,
    };
    const saved = id
      ? await db.from('carrier_platforms').update(record).eq('id', id).select('id').single()
      : await db.from('carrier_platforms').insert({ ...record, created_by: session.user.id }).select('id').single();
    if (saved.error) throw databaseError(saved.error);
    if (!isRecord(saved.data) || !isUuid(saved.data.id)) throw new Error('Carrier save returned invalid data.');
    const platformId = saved.data.id;
    const cleared = await db.from('carrier_producer_codes').delete().eq('platform_id', platformId);
    if (cleared.error) throw databaseError(cleared.error);
    if (producerCodes.length) {
      const inserted = await db.from('carrier_producer_codes').insert(producerCodes.map((code) => ({
        platform_id: platformId, ...code, created_by: session.user.id, updated_at: new Date().toISOString(),
      })));
      if (inserted.error) throw databaseError(inserted.error);
    }
    return reply({ id: platformId }, 201);
  } catch (error) { return workspaceApiError(error, 'carrier-portals/save'); }
}
