import { describe, expect, it } from 'vitest';
import { currentPolicyCheckin, type PolicyCheckinCheckpoint } from './policy-checkin-schedule';

const personal: PolicyCheckinCheckpoint[] = [90, 45, 20, 10].map((days) => ({
  id: `${days}-day`, daysBeforeRenewal: days,
}));
const commercial: PolicyCheckinCheckpoint[] = [
  { id: 'midterm', daysBeforeRenewal: 'midterm' },
  ...[120, 90, 60, 30].map((days) => ({ id: `${days}-day`, daysBeforeRenewal: days })),
];
const current = (when: string, schedule = personal) =>
  currentPolicyCheckin('2026-01-01', '2026-06-30', schedule, new Date(when), 'America/Phoenix');

describe('policy check-in scheduling', () => {
  it('uses the agency calendar and the personal renewal offsets', () => {
    expect(current('2026-04-01T04:30:00Z').status).toBe('not_due');
    expect(current('2026-04-01T08:00:00Z').due).toEqual({ date: '2026-04-01', checkpoints: ['90-day'] });
    expect(current('2026-05-16T08:00:00Z').due).toEqual({ date: '2026-05-16', checkpoints: ['45-day'] });
    expect(current('2026-06-10T08:00:00Z').due).toEqual({ date: '2026-06-10', checkpoints: ['20-day'] });
    expect(current('2026-06-20T08:00:00Z').due).toEqual({ date: '2026-06-20', checkpoints: ['10-day'] });
  });

  it('selects only the latest reached checkpoint after activation or missed runs', () => {
    expect(current('2026-06-25T18:00:00Z').due).toEqual({ date: '2026-06-20', checkpoints: ['10-day'] });
    expect(current('2026-06-30T18:00:00Z').status).toBe('outside_term');
  });

  it('calculates the commercial midpoint from the actual term and merges overlapping checkpoints', () => {
    const annual = currentPolicyCheckin('2026-01-01', '2027-01-01', commercial,
      new Date('2026-07-02T18:00:00Z'), 'America/Phoenix');
    expect(annual.due).toEqual({ date: '2026-07-02', checkpoints: ['midterm'] });
    const overlapping = currentPolicyCheckin('2026-01-01', '2026-03-02', commercial,
      new Date('2026-01-31T18:00:00Z'), 'America/Phoenix');
    expect(overlapping.due).toEqual({ date: '2026-01-31', checkpoints: ['midterm', '30-day'] });
  });

  it('rejects invalid terms and checkpoint definitions rather than inventing dates', () => {
    expect(currentPolicyCheckin('2026-02-30', '2026-06-30', personal, new Date(), 'America/Phoenix').status).toBe('invalid_dates');
    expect(currentPolicyCheckin(null, '2026-06-30', personal, new Date(), 'America/Phoenix').status).toBe('invalid_dates');
    expect(() => current('2026-04-01T18:00:00Z', [
      { id: 'duplicate', daysBeforeRenewal: 90 }, { id: 'duplicate', daysBeforeRenewal: 45 },
    ])).toThrow('Invalid policy check-in checkpoint.');
  });
});
