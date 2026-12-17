import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkspaceTask } from '@crm/shared';
import { getApiSession } from '../../../../lib/api-auth';
import { getSupabaseServerClient } from '../../../../lib/supabase-server';
import { getAgencyTimeZone } from '../../../../lib/automation-settings';
import { assertTaskScope, isAssignedRecord, taskScope } from '../../../../lib/task-access';
import { staffRecordScope } from '../../../../lib/staff-records';
import type { RequestAccess } from '../../../../lib/team-request-access';
import { parseTaskDueDate } from '../../../../lib/task-timeliness';
import { absoluteDateTime, isUuid } from '../../../../lib/workspace-validation';
import { WorkspaceError } from '../../../../lib/record-scope';
import { databaseError, workspaceApiError, workspaceBody } from '../../../../lib/workspace-api';

async function authorizedTask(db: SupabaseClient, actor: string, access: RequestAccess | undefined,
  id: string, permission: 'tasks.view' | 'tasks.edit'): Promise<WorkspaceTask> {
  const scope = taskScope(access, permission);
  const policyScope = staffRecordScope(access, 'policies');
  if (!scope) throw new WorkspaceError('Task access is required.', 403);
  const result = await db.from('tasks').select('*').eq('id', id).maybeSingle<WorkspaceTask>();
  if (result.error) throw databaseError(result.error);
  if (!result.data || result.data.action_category !== 'policy_checkin' || !result.data.account_id) {
    throw new WorkspaceError('Check-in task not found.', 404);
  }
  if (scope === 'self' || !policyScope) {
    const allowed = await db.rpc('can_work_policy_checkin', { p_actor: actor, p_task: id, p_permission: permission });
    if (allowed.error) throw databaseError(allowed.error);
    if (allowed.data !== true) throw new WorkspaceError('This check-in is outside your assigned work.', 403);
    return result.data;
  }
  await assertTaskScope(db, actor, scope, result.data);
  if (policyScope === 'assigned' && !(await isAssignedRecord(db, actor, 'client', result.data.account_id))) {
    throw new WorkspaceError('This policy is outside your assigned accounts.', 403);
  }
  return result.data;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const id = request.nextUrl.searchParams.get('task_id');
    if (!isUuid(id)) throw new WorkspaceError('Choose a valid check-in task.', 400);
    const task = await authorizedTask(db, session.user.id, session.teamAccess, id, 'tasks.view');
    const items = await db.from('policy_checkin_items')
      .select('id,policy_id,term_start,term_end,checkpoint_date,purpose,due_at,status').eq('task_id', id).order('checkpoint_date');
    if (items.error) throw databaseError(items.error);
    const ids = [...new Set((items.data ?? []).map((item) => item.policy_id))];
    const policies = ids.length ? await db.from('policies').select('id,carrier,line_of_business,policy_number').in('id', ids)
      : { data: [], error: null };
    if (policies.error) throw databaseError(policies.error);
    const byId = new Map((policies.data ?? []).map((policy) => [policy.id, policy]));
    return NextResponse.json({ updated_at: task.updated_at, items: (items.data ?? []).map((item) => ({ ...item, policy: byId.get(item.policy_id) ?? null })) },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return workspaceApiError(error, 'tasks/policy-checkin'); }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getApiSession(request);
  if (session.error) return session.error;
  const db = getSupabaseServerClient();
  if (!db) return NextResponse.json({ message: 'The CRM database is not connected.' }, { status: 503 });
  try {
    const body = await workspaceBody(request);
    if (body.action === 'reopen') {
      if (!isUuid(body.task_id) || !absoluteDateTime(body.expected_updated_at)
        || Object.keys(body).some((key) => !['action', 'task_id', 'expected_updated_at'].includes(key))) {
        throw new WorkspaceError('Choose a valid check-in task and version.', 400);
      }
      await authorizedTask(db, session.user.id, session.teamAccess, body.task_id, 'tasks.edit');
      const reopened = await db.rpc('reopen_policy_checkin', {
        p_task: body.task_id, p_actor: session.user.id, p_expected_updated_at: body.expected_updated_at,
      });
      if (reopened.error) throw databaseError(reopened.error);
      return NextResponse.json({ ok: true });
    }
    if (!isUuid(body.task_id) || !Array.isArray(body.item_ids) || !body.item_ids.length
      || body.item_ids.length > 1000 || !body.item_ids.every(isUuid) || new Set(body.item_ids).size !== body.item_ids.length
      || (body.outcome !== 'completed' && body.outcome !== 'no_answer')
      || typeof body.notes !== 'string' || !body.notes.trim() || body.notes.trim().length > 2000
      || !absoluteDateTime(body.expected_updated_at)
      || Object.keys(body).some((key) => !['task_id', 'item_ids', 'outcome', 'notes', 'expected_updated_at', 'follow_up_at'].includes(key))) {
      throw new WorkspaceError('Choose checkpoints and enter a note and valid outcome.', 400);
    }
    await authorizedTask(db, session.user.id, session.teamAccess, body.task_id, 'tasks.edit');
    const followUp = body.outcome === 'no_answer'
      ? await parseTaskDueDate(body.follow_up_at, () => getAgencyTimeZone(db)) : null;
    if (body.outcome === 'no_answer' && (!followUp || Date.parse(followUp) <= Date.now())
      || body.outcome === 'completed' && body.follow_up_at !== undefined && body.follow_up_at !== null) {
      throw new WorkspaceError('Choose a future follow-up date for an unanswered attempt.', 400);
    }
    const saved = await db.rpc('record_policy_checkin', {
      p_task: body.task_id, p_actor: session.user.id, p_expected_updated_at: body.expected_updated_at,
      p_item_ids: body.item_ids, p_outcome: body.outcome, p_notes: body.notes.trim(), p_follow_up_at: followUp,
    });
    if (saved.error) throw databaseError(saved.error);
    return NextResponse.json(saved.data);
  } catch (error) { return workspaceApiError(error, 'tasks/policy-checkin'); }
}
