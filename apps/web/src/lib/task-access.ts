import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkspaceTask } from '@crm/shared';
import type { RequestAccess } from './team-request-access';
import { mineFilter } from './record-owners';
import { WorkspaceError } from './record-scope';
import { databaseError } from './workspace-api';

export type TaskScope = 'agency' | 'assigned' | 'self';

export function taskScope(access: RequestAccess | undefined, permission: 'tasks.view' | 'tasks.edit'): TaskScope | null {
  if (access?.mode === 'legacy') return 'agency';
  const scope = access?.mode === 'restricted' ? access.grants[permission] : null;
  return scope === 'agency' || scope === 'assigned' || scope === 'self' ? scope : null;
}

export async function isAssignedRecord(db: SupabaseClient, actor: string, type: string, id: string): Promise<boolean> {
  if (type !== 'lead' && type !== 'client') return false;
  const result = await db.from(type === 'lead' ? 'leads' : 'clients').select('id')
    .eq('id', id).or(mineFilter(actor)).maybeSingle();
  if (result.error) throw databaseError(result.error);
  return Boolean(result.data);
}

export async function assertTaskScope(
  db: SupabaseClient, actor: string, scope: TaskScope,
  task: Pick<WorkspaceTask, 'created_by_user_id' | 'related_type' | 'related_id' | 'account_id' | 'assignee'>,
): Promise<void> {
  if (scope === 'agency') return;
  if (scope === 'self' && task.created_by_user_id === actor && !task.related_id && !task.account_id) return;
  if (scope === 'assigned' && task.created_by_user_id === actor && !task.related_id && !task.account_id) return;
  if (!task.related_id && !task.account_id && task.assignee) {
    const result = await db.rpc('task_is_personal_assignee', { p_actor: actor, p_assignee: task.assignee });
    if (result.error) throw databaseError(result.error);
    if (result.data === true) return;
  }
  if (scope === 'self') throw new WorkspaceError('This task is outside your access.', 403);
  if ((task.related_type && task.related_id && await isAssignedRecord(db, actor, task.related_type, task.related_id))
    || (task.account_id && await isAssignedRecord(db, actor, 'client', task.account_id))) return;
  throw new WorkspaceError('This task is outside your assigned records.', 403);
}
