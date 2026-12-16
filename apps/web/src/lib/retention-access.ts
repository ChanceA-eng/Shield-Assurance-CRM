import type { SupabaseClient } from '@supabase/supabase-js';
import { staffPolicyRequestScope, type RequestAccess } from './team-request-access';
import { databaseError } from './workspace-api';

export async function retentionWriteScope(db: SupabaseClient, actor: string, access: RequestAccess | undefined): Promise<'agency' | 'assigned' | null> {
  if (access?.mode !== 'legacy') return staffPolicyRequestScope(access);
  if (access.policyAdmin !== undefined) return access.policyAdmin ? 'agency' : null;
  if (access.verifiedOwnerFallback) return 'agency';
  const result = await db.from('agency_members').select('user_id').eq('user_id', actor).eq('role', 'owner').eq('active', true).maybeSingle();
  if (result.error) throw databaseError(result.error);
  return result.data ? 'agency' : null;
}
