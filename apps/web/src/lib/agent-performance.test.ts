import { describe, expect, it } from 'vitest';
import { agentPerformance, type PerformanceCredit, type PerformanceMember } from './agent-performance';

const members: PerformanceMember[] = [
  { user_id: 'a', team_name: 'Alex', email: 'alex@example.invalid', active: true },
  { user_id: 'b', team_name: 'Alex', email: 'other@example.invalid', active: false },
];
const credit = (id: string, seller: string | null, premium: number): PerformanceCredit => ({
  policy_id: id, seller_user_id: seller, bound_on: '2026-12-01', written_premium: premium, revision: 1,
  policies: { id, client_id: null, insured_name: 'Example', carrier: 'Carrier', status: 'issued' },
});

describe('agent performance', () => {
  it('ranks explicit credits without attributing unassigned policies or ambiguous task names', () => {
    const rows = agentPerformance(members, [credit('one', 'a', 100.25), credit('two', 'a', 20.5), credit('three', null, 300)], [
      { assignee: ' ALEX@example.invalid ', due_date: '2026-12-02T18:00:00Z', completed_at: '2026-12-02T17:00:00Z' },
      { assignee: 'alex@example.invalid', due_date: '2026-12-02T16:00:00Z', completed_at: '2026-12-02T17:00:00Z' },
      { assignee: 'alex@example.invalid', due_date: null, completed_at: '2026-12-02T17:00:00Z' },
      { assignee: 'Alex', due_date: '2026-12-02T18:00:00Z', completed_at: '2026-12-02T17:00:00Z' },
    ]);
    expect(rows.find((row) => row.id === 'a')).toMatchObject({ premium: 120.75, onTime: 1, timed: 2, untimed: 1 });
    expect(rows.find((row) => row.id === null)).toMatchObject({ premium: 300, onTime: null, timed: null });
    expect(rows.find((row) => row.id === 'b')).toMatchObject({ premium: 0, onTime: 0, timed: 0 });
  });

  it('does not present task metrics when task access is unavailable', () => {
    expect(agentPerformance(members, [], null)[0]).toMatchObject({ onTime: null, timed: null, untimed: null });
  });

  it('uses shared ranks for equal premium and never ranks unassigned credit', () => {
    const rows = agentPerformance(members, [credit('one', 'a', 100), credit('two', 'b', 100), credit('three', null, 300)], []);
    expect(rows.map((row) => [row.id, row.rank])).toEqual([['a', 1], ['b', 1], [null, null]]);
  });

  it('rejects missing credited members instead of attributing their sales elsewhere', () => {
    expect(() => agentPerformance(members, [credit('one', 'unknown', 50)], [])).toThrow('missing from the team directory');
  });
});
