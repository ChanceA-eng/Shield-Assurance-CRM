import { createHash, randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { WorkspaceError } from './record-scope';

export async function removeAllFactors(db: SupabaseClient, userId: string): Promise<void> {
  const listed = await db.auth.admin.mfa.listFactors({ userId });
  if (listed.error) throw new WorkspaceError('Two-step verification could not be reset. Retry.', 503);
  for (const factor of listed.data.factors) {
    const removed = await db.auth.admin.mfa.deleteFactor({ userId, id: factor.id });
    if (removed.error) throw new WorkspaceError('Two-step verification could not be reset. Retry.', 503);
  }
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function generateRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const chars = Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

export function normalizeRecoveryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase().replace(/[\s-]/g, '');
  return /^[abcdefghjkmnpqrstuvwxyz23456789]{10}$/.test(clean) ? clean : null;
}

export function hashRecoveryCode(userId: string, normalized: string): string {
  return createHash('sha256').update(`${userId}:${normalized}`).digest('hex');
}
