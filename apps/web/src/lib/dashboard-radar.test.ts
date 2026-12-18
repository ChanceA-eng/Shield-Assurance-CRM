import { describe, expect, it } from 'vitest';
import { matchesRadarTask, parseRadarFilter, radarProgress, radarTaskBucket, radarTaskCategory, type RadarTask } from './dashboard-radar';

const now = new Date('2026-12-17T19:00:00Z');
const zone = 'America/Phoenix';
const task = (overrides: Partial<RadarTask>): RadarTask => ({
  id: 'task', status: 'open', due_date: null, completed_at: null,
  related_type: null, action_category: null, renewal_policy_id: null, ...overrides,
});

describe('dashboard radar', () => {
  it('validates dashboard links before applying the task filters', () => {
    expect(parseRadarFilter(new URLSearchParams())).toBeNull();
    expect(parseRadarFilter(new URLSearchParams('radarAgent=self&radarBucket=overdue&radarCategory=leads')))
      .toEqual({ agent: 'self', bucket: 'overdue', category: 'leads' });
    expect(() => parseRadarFilter(new URLSearchParams('radarAgent=other&radarBucket=overdue&radarCategory=leads'))).toThrow();
    expect(() => parseRadarFilter(new URLSearchParams('radarAgent=self&radarBucket=today'))).toThrow();
  });
  it('uses disjoint time buckets and the exact due time', () => {
    expect(radarTaskBucket(task({ due_date: '2026-12-17T18:59:59Z' }), now, zone)).toBe('overdue');
    expect(radarTaskBucket(task({ due_date: '2026-12-17T19:00:00Z' }), now, zone)).toBe('today');
    expect(radarTaskBucket(task({ due_date: '2026-12-18T07:00:00Z' }), now, zone)).toBe('upcoming');
    expect(radarTaskBucket(task({ due_date: '2026-12-19T19:00:00Z' }), now, zone)).toBe('upcoming');
    expect(radarTaskBucket(task({ due_date: '2026-12-19T19:00:01Z' }), now, zone)).toBeNull();
    expect(radarTaskBucket(task({ status: 'completed', due_date: '2026-12-17T18:00:00Z' }), now, zone)).toBeNull();
  });

  it('uses structured category precedence without guessing from a title', () => {
    expect(radarTaskCategory(task({ action_category: 'policy_checkin', related_type: 'lead' }))).toBe('renewals');
    expect(radarTaskCategory(task({ renewal_policy_id: 'policy', related_type: 'client' }))).toBe('renewals');
    expect(radarTaskCategory(task({ action_category: 'reply', related_type: 'lead' }))).toBe('messages');
    expect(radarTaskCategory(task({ related_type: 'lead' }))).toBe('leads');
    expect(radarTaskCategory(task({ action_category: 'service' }))).toBe('other');
  });

  it('filters the task destination by both category and timing', () => {
    const filter = { bucket: 'overdue', category: 'renewals' } as const;
    expect(matchesRadarTask(task({ due_date: '2026-12-17T18:00:00Z', renewal_policy_id: 'p' }), filter, now, zone)).toBe(true);
    expect(matchesRadarTask(task({ due_date: '2026-12-17T18:00:00Z', related_type: 'lead' }), filter, now, zone)).toBe(false);
    expect(matchesRadarTask(task({ due_date: '2026-12-17T20:00:00Z', renewal_policy_id: 'p' }), filter, now, zone)).toBe(false);
  });

  it('counts the distinct union for today and excludes invalid weekly timing', () => {
    const rows = [
      task({ id: 'due', due_date: '2026-12-18T01:00:00Z' }),
      task({ id: 'done', status: 'completed', due_date: '2026-12-16T18:00:00Z', completed_at: '2026-12-17T18:00:00Z' }),
      task({ id: 'early', status: 'completed', due_date: '2026-12-18T01:00:00Z', completed_at: '2026-12-17T17:00:00Z' }),
      task({ id: 'no-date', status: 'completed', completed_at: '2026-12-17T17:00:00Z' }),
      task({ id: 'last-week', status: 'completed', due_date: '2026-12-18T01:00:00Z', completed_at: '2026-12-13T17:00:00Z' }),
    ];
    expect(radarProgress([...rows, rows[1]], now, zone)).toEqual({
      completedToday: 3, totalToday: 5, onTimeThisWeek: 1, timedThisWeek: 2,
    });
  });
});
