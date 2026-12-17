import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { reauthenticate } from '../../../../lib/account-security';
import { generateRecoveryCodes, hashRecoveryCode } from '../../../../lib/mfa-recovery';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Account security is unavailable.', 503);
    const result = await db.rpc('mfa_recovery_remaining', { p_actor: session.user.id });
    if (result.error) throw databaseError(result.error);
    return NextResponse.json({ remaining: Number(result.data ?? 0) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'account/mfa-recovery'); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Account security is unavailable.', 503);
    const body = await workspaceBody(request);
    await reauthenticate(db, session.user, body.current_password);
    const factors = await db.auth.admin.mfa.listFactors({ userId: session.user.id });
    if (factors.error || !factors.data.factors.some((factor) => factor.status === 'verified')) {
      throw new WorkspaceError('Turn on two-step verification before creating recovery codes.', 409);
    }
    const codes = generateRecoveryCodes();
    const saved = await db.rpc('replace_mfa_recovery_codes', {
      p_actor: session.user.id, p_hashes: codes.map((code) => hashRecoveryCode(session.user.id, code.replace('-', ''))),
    });
    if (saved.error) throw databaseError(saved.error);
    return NextResponse.json({ codes }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'account/mfa-recovery'); }
}
