import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseError } from './workspace-api';

export const ownerScopes = ['all', 'mine', 'unassigned'] as const;
export type OwnerScope = typeof ownerScopes[number];

export interface RecordOwners {
  agent_user_id?: string | null;
  csr_user_id?: string | null;
}

export function parseOwnerScope(value: string | null): OwnerScope | null {
  if (value === null) return 'all';
  return ownerScopes.find((scope) => scope === value) ?? null;
}

// "Mine" covers both the producer and CSR slots; "unassigned" means no producer yet.
export function matchesOwnerScope(scope: OwnerScope, userId: string, record: RecordOwners): boolean {
  if (scope === 'mine') return record.agent_user_id === userId || record.csr_user_id === userId;
  if (scope === 'unassigned') return !record.agent_user_id;
  return true;
}

export type OwnerLabels = ReadonlyMap<string, string>;

export async function loadOwnerLabels(db: SupabaseClient): Promise<OwnerLabels> {
  const { data, error } = await db.from('agency_members').select('user_id,email,team_name');
  if (error) throw databaseError(error);
  return new Map((data ?? []).map((member: { user_id: string; email: string; team_name: string | null }) =>
    [member.user_id, member.team_name?.trim() || member.email]));
}

export function ownerLabels(labels: OwnerLabels, record: RecordOwners): { producer_label: string | null; csr_label: string | null } {
  return {
    producer_label: record.agent_user_id ? labels.get(record.agent_user_id) ?? null : null,
    csr_label: record.csr_user_id ? labels.get(record.csr_user_id) ?? null : null,
  };
}

// PostgREST filter matching either assignment slot for the signed-in user.
export function mineFilter(userId: string): string {
  return `agent_user_id.eq.${userId},csr_user_id.eq.${userId}`;
}

// Restricted "assigned" access covers records where the user is the producer or the CSR.
export function isAssignedTo(record: { agent_user_id?: unknown; csr_user_id?: unknown }, userId: string): boolean {
  return record.agent_user_id === userId || record.csr_user_id === userId;
}
