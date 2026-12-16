import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { databaseError, workspaceApiError, workspaceBody, assertSameOriginJson } from '../../../../lib/workspace-api';
import { WorkspaceError } from '../../../../lib/record-scope';
import { hasTeamPermission } from '../../../../lib/team-request-access';
import { staffRecordScope } from '../../../../lib/staff-records';
import { retentionWriteScope } from '../../../../lib/retention-access';

type Settings = { premium_percent: number; premium_dollars: number | null; revision: number };
const columns = 'premium_percent,premium_dollars,revision';

function schemaError(error: { code?: string; message: string }): never {
  if (error.code === 'PGRST205' || error.code === '42P01') {
    throw new WorkspaceError('Retention settings are not installed. Apply migration 20261211140000_retention_center.', 503);
  }
  throw databaseError(error);
}

export async function GET(request: NextRequest) {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    if (!staffRecordScope(session.teamAccess, 'policies')) throw new WorkspaceError('Account and policy access is required.', 403);
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Database not configured.', 503);
    const { data, error } = await db.from('retention_center_settings').select(columns).eq('id', 1).single<Settings>();
    if (error) schemaError(error);
    return NextResponse.json({ settings: data }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return workspaceApiError(error, 'retention/settings');
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    assertSameOriginJson(request);
    const access = session.teamAccess;
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Database not configured.', 503);
    if (!access || (access.mode === 'legacy'
      ? !(await retentionWriteScope(db, session.user.id, access))
      : !hasTeamPermission(access, 'agency.manage'))) {
      throw new WorkspaceError('Only an agency administrator can change retention settings.', 403);
    }
    const body = await workspaceBody(request);
    const percent = body.premium_percent;
    const dollars = body.premium_dollars;
    const revision = body.revision;
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 10000
      || Math.abs(percent * 100 - Math.round(percent * 100)) > 1e-6
      || (dollars !== null && (typeof dollars !== 'number' || !Number.isFinite(dollars) || dollars < 0 || dollars > 999999999999.99
        || Math.abs(dollars * 100 - Math.round(dollars * 100)) > 1e-6))
      || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
      throw new WorkspaceError('Enter valid premium thresholds and a current settings version.', 400);
    }
    const { data, error } = await db.from('retention_center_settings')
      .update({ premium_percent: percent, premium_dollars: dollars, updated_by: session.user.id })
      .eq('id', 1).eq('revision', revision).select(columns).maybeSingle<Settings>();
    if (error) schemaError(error);
    if (!data) throw new WorkspaceError('Retention settings changed. Refresh and try again.', 409);
    return NextResponse.json({ settings: data });
  } catch (error) {
    return workspaceApiError(error, 'retention/settings');
  }
}
