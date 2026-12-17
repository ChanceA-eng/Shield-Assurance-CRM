import { NextRequest, NextResponse } from 'next/server';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { securityLimit } from '../../../../lib/account-security';
import { hashRecoveryCode, normalizeRecoveryCode, removeAllFactors } from '../../../../lib/mfa-recovery';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';

// A recovery code replaces a lost authenticator: it is spent, the old factor is removed, and the user re-enrolls.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  try {
    const db = getSupabaseServerClient();
    if (!db) throw new WorkspaceError('Account security is unavailable.', 503);
    const body = await workspaceBody(request);
    await securityLimit(db, 'mfa-recovery', session.user.id, 10);
    const code = normalizeRecoveryCode(body.code);
    if (!code) throw new WorkspaceError('Enter a recovery code like abcde-fghjk.', 400);
    const used = await db.rpc('consume_mfa_recovery_code', { p_actor: session.user.id, p_hash: hashRecoveryCode(session.user.id, code) });
    if (used.error) throw databaseError(used.error);
    if (used.data !== true) throw new WorkspaceError('That recovery code is not valid or was already used.', 403);
    await removeAllFactors(db, session.user.id);
    const cleared = await db.rpc('clear_mfa_recovery_codes', { p_actor: session.user.id, p_target: session.user.id, p_action: 'mfa_reset_by_recovery_code' });
    if (cleared.error) throw databaseError(cleared.error);
    return NextResponse.json({ message: 'Two-step verification was reset. Set it up again to protect your account.' });
  } catch (error) { return workspaceApiError(error, 'auth/mfa-recovery'); }
}
