import { addAgencyDays, agencyDateTimeInput, agencyInputToIso, endOfAgencyDay, startOfAgencyDay } from './agency-time';

export type RadarBucket = 'overdue' | 'today' | 'upcoming';
export type RadarCategory = 'renewals' | 'leads' | 'messages' | 'other';
export const radarBuckets: RadarBucket[] = ['overdue', 'today', 'upcoming'];
export const radarCategories: RadarCategory[] = ['renewals', 'leads', 'messages', 'other'];
export const radarBucketLabels: Record<RadarBucket, string> = { overdue: 'Overdue', today: 'Today', upcoming: 'Next 48 hours' };
export const radarCategoryLabels: Record<RadarCategory, string> = {
  renewals: 'Renewals / check-ins', leads: 'Lead work', messages: 'Calls and messages', other: 'Other',
};
export type RadarFilter = { agent: string; bucket: RadarBucket; category: RadarCategory };

export function parseRadarFilter(params: URLSearchParams): RadarFilter | null {
  const agent = params.get('radarAgent');
  const bucket = radarBuckets.find((value) => value === params.get('radarBucket'));
  const category = radarCategories.find((value) => value === params.get('radarCategory'));
  if (agent === null && !params.has('radarBucket') && !params.has('radarCategory')) return null;
  if (!agent || (agent !== 'self' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agent))
    || !bucket || !category) throw new Error('Invalid dashboard task filter.');
  return { agent, bucket, category };
}

export interface RadarTask {
  id: string;
  status: string;
  due_date: string | null;
  completed_at: string | null;
  related_type: string | null;
  action_category: string | null;
  renewal_policy_id: string | null;
}

function timestamp(value: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function radarTaskCategory(task: Pick<RadarTask, 'related_type' | 'action_category' | 'renewal_policy_id'>): RadarCategory {
  if (task.renewal_policy_id || task.action_category === 'policy_checkin' || task.related_type === 'renewal_pipeline') return 'renewals';
  if (task.action_category === 'reply' || task.action_category === 'call') return 'messages';
  if (task.related_type === 'lead') return 'leads';
  return 'other';
}

export function radarTaskBucket(task: Pick<RadarTask, 'status' | 'due_date'>, now: Date, timeZone: string): RadarBucket | null {
  if (task.status !== 'open') return null;
  const due = timestamp(task.due_date);
  if (due === null) return null;
  if (due < now.getTime()) return 'overdue';
  if (due < endOfAgencyDay(now, timeZone).getTime()) return 'today';
  return due <= now.getTime() + 48 * 60 * 60 * 1000 ? 'upcoming' : null;
}

export function matchesRadarTask(task: Pick<RadarTask, 'status' | 'due_date' | 'related_type' | 'action_category' | 'renewal_policy_id'>,
  filter: Pick<RadarFilter, 'bucket' | 'category'>, now: Date, timeZone: string): boolean {
  return radarTaskBucket(task, now, timeZone) === filter.bucket && radarTaskCategory(task) === filter.category;
}

export interface RadarProgress {
  completedToday: number;
  totalToday: number;
  onTimeThisWeek: number;
  timedThisWeek: number;
}

export function radarWeekStart(now: Date, timeZone: string): Date {
  const localDate = agencyDateTimeInput(now, timeZone).slice(0, 10);
  const weekday = new Date(`${localDate}T00:00:00Z`).getUTCDay();
  const weekDate = addAgencyDays(localDate, -((weekday + 6) % 7), timeZone);
  const weekStart = agencyInputToIso(`${weekDate}T00:00`, timeZone);
  if (!weekStart) throw new Error('Unable to calculate the agency week.');
  return new Date(weekStart);
}

export function radarProgress(tasks: RadarTask[], now: Date, timeZone: string): RadarProgress {
  const dayStart = startOfAgencyDay(now, timeZone).getTime();
  const dayEnd = endOfAgencyDay(now, timeZone).getTime();
  const weekStartMs = radarWeekStart(now, timeZone).getTime();
  const result: RadarProgress = { completedToday: 0, totalToday: 0, onTimeThisWeek: 0, timedThisWeek: 0 };
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.id) || (task.status !== 'open' && task.status !== 'completed')) continue;
    seen.add(task.id);
    const due = timestamp(task.due_date);
    const completed = task.status === 'completed' ? timestamp(task.completed_at) : null;
    const dueToday = due !== null && due >= dayStart && due < dayEnd;
    const completedToday = completed !== null && completed >= dayStart && completed < dayEnd && completed <= now.getTime();
    if (dueToday || completedToday) result.totalToday++;
    if (completedToday) result.completedToday++;
    if (completed !== null && completed >= weekStartMs && completed <= now.getTime() && due !== null) {
      result.timedThisWeek++;
      if (completed <= due) result.onTimeThisWeek++;
    }
  }
  return result;
}
