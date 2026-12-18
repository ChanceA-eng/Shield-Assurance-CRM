import type { SupabaseClient } from '@supabase/supabase-js';
import { endOfAgencyDay, startOfAgencyDay } from './agency-time';
import { radarProgress, radarTaskBucket, radarTaskCategory, radarWeekStart, type RadarBucket, type RadarCategory, type RadarProgress, type RadarTask } from './dashboard-radar';
import { databaseError } from './workspace-api';
import { isRecord } from './workspace-validation';

export type RadarCounts = Record<RadarBucket, Record<RadarCategory, number>>;
export interface RadarTaskSummary { counts: RadarCounts; progress: RadarProgress }

function isTask(row: unknown): row is RadarTask {
  if (!isRecord(row) || typeof row.id !== 'string' || typeof row.status !== 'string') return false;
  return ['due_date', 'completed_at', 'related_type', 'action_category', 'renewal_policy_id']
    .every((key) => row[key] === null || typeof row[key] === 'string');
}

export async function loadRadarTasks(db: SupabaseClient, actor: string, agent: string, now: Date, timeZone: string): Promise<RadarTaskSummary> {
  const start = startOfAgencyDay(now, timeZone).toISOString();
  const end = endOfAgencyDay(now, timeZone).toISOString();
  const week = radarWeekStart(now, timeZone).toISOString();
  const horizon = new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString();
  const rows: RadarTask[] = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await db.rpc('dashboard_personal_tasks', { p_actor: actor, p_agent: agent })
      .select('id,status,due_date,completed_at,related_type,action_category,renewal_policy_id')
      .in('status', ['open', 'completed'])
      .or(`and(status.eq.open,due_date.lte.${horizon}),and(status.eq.completed,due_date.gte.${start},due_date.lt.${end}),and(status.eq.completed,completed_at.gte.${week},completed_at.lte.${now.toISOString()})`)
      .order('id').range(offset, offset + 999);
    if (result.error) throw databaseError(result.error);
    const data: unknown = result.data;
    if (!Array.isArray(data) || !data.every(isTask)) throw new Error('Personal task data was invalid.');
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const counts: RadarCounts = {
    overdue: { renewals: 0, leads: 0, messages: 0, other: 0 },
    today: { renewals: 0, leads: 0, messages: 0, other: 0 },
    upcoming: { renewals: 0, leads: 0, messages: 0, other: 0 },
  };
  for (const task of rows) {
    const bucket = radarTaskBucket(task, now, timeZone);
    if (bucket) counts[bucket][radarTaskCategory(task)]++;
  }
  return { counts, progress: radarProgress(rows, now, timeZone) };
}
