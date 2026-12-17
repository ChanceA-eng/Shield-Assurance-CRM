import { agencyDateTimeInput } from './agency-time';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PolicyCheckinCheckpoint {
  id: string;
  daysBeforeRenewal: number | 'midterm';
}

export interface PolicyCheckinDue {
  date: string;
  checkpoints: string[];
}

function calendarDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return null;
  return timestamp / DAY_MS;
}

export const CHECKIN_ACTIVE_POLICY_STATUSES = ['active', 'issued', 'bound', 'in_force', 'inforce', 'Active', 'Issued', 'Bound'] as const;

export function validPolicyCheckinTerm(effectiveDate: string | null, renewalDate: string | null): boolean {
  const start = effectiveDate ? calendarDay(effectiveDate) : null;
  const end = renewalDate ? calendarDay(renewalDate) : null;
  return start !== null && end !== null && end > start;
}

/**
 * Returns only the latest reached checkpoint, so enabling the workflow or
 * recovering after a missed run does not create historical tasks.
 */
export function currentPolicyCheckin(
  effectiveDate: string | null,
  renewalDate: string | null,
  checkpoints: PolicyCheckinCheckpoint[],
  now: Date,
  timeZone: string,
): { status: 'invalid_dates' | 'outside_term' | 'not_due'; due: null }
  | { status: 'due'; due: PolicyCheckinDue } {
  const start = effectiveDate ? calendarDay(effectiveDate) : null;
  const end = renewalDate ? calendarDay(renewalDate) : null;
  if (start === null || end === null || end <= start) return { status: 'invalid_dates', due: null };
  const today = calendarDay(agencyDateTimeInput(now, timeZone).slice(0, 10));
  if (today === null) throw new Error('Invalid agency date.');
  if (today < start || today >= end) return { status: 'outside_term', due: null };

  const seen = new Set<string>();
  const dates = new Map<number, string[]>();
  for (const checkpoint of checkpoints) {
    if (!checkpoint.id || seen.has(checkpoint.id)
      || (checkpoint.daysBeforeRenewal !== 'midterm'
        && (!Number.isInteger(checkpoint.daysBeforeRenewal) || checkpoint.daysBeforeRenewal < 1))) {
      throw new Error('Invalid policy check-in checkpoint.');
    }
    seen.add(checkpoint.id);
    const date = checkpoint.daysBeforeRenewal === 'midterm'
      ? start + Math.floor((end - start) / 2)
      : end - checkpoint.daysBeforeRenewal;
    if (date < start || date >= end || date > today) continue;
    dates.set(date, [...(dates.get(date) ?? []), checkpoint.id]);
  }
  let latest: [number, string[]] | null = null;
  for (const entry of dates) if (!latest || entry[0] > latest[0]) latest = entry;
  if (!latest) return { status: 'not_due', due: null };
  return { status: 'due', due: { date: new Date(latest[0] * DAY_MS).toISOString().slice(0, 10), checkpoints: latest[1] } };
}
