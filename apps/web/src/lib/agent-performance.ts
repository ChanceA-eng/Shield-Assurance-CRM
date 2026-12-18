export interface PerformanceMember {
  user_id: string;
  team_name: string | null;
  email: string | null;
  active: boolean;
}

export interface PerformancePolicy {
  id: string;
  client_id: string | null;
  insured_name: string;
  carrier: string;
  status: string;
}

export interface PerformanceCredit {
  policy_id: string;
  seller_user_id: string | null;
  bound_on: string;
  written_premium: number;
  revision: number;
  policies: PerformancePolicy;
}

export interface PerformanceTask {
  assignee: string | null;
  due_date: string | null;
  completed_at: string;
}

export interface AgentPerformance {
  id: string | null;
  name: string;
  active: boolean;
  rank: number | null;
  policies: PerformanceCredit[];
  premium: number;
  onTime: number | null;
  timed: number | null;
  untimed: number | null;
}

const alias = (value: string | null): string => value?.trim().toLowerCase() ?? '';

export function agentPerformance(members: PerformanceMember[], credits: PerformanceCredit[], tasks: PerformanceTask[] | null): AgentPerformance[] {
  const rows = new Map<string | null, AgentPerformance>();
  const aliases = new Map<string, Set<string>>();
  for (const member of members) {
    rows.set(member.user_id, { id: member.user_id, name: member.team_name?.trim() || member.email || 'Unnamed agent', rank: null,
      active: member.active, policies: [], premium: 0, onTime: tasks ? 0 : null, timed: tasks ? 0 : null, untimed: tasks ? 0 : null });
    for (const value of [alias(member.team_name), alias(member.email)]) {
      if (!value) continue;
      const ids = aliases.get(value) ?? new Set<string>();
      ids.add(member.user_id);
      aliases.set(value, ids);
    }
  }
  for (const credit of credits) {
    const id = credit.seller_user_id;
    if (id !== null && !rows.has(id)) throw new Error('A credited agent is missing from the team directory.');
    if (!rows.has(id)) rows.set(null, { id: null, name: 'Unassigned', active: false, rank: null, policies: [], premium: 0, onTime: null, timed: null, untimed: null });
    const row = rows.get(id)!;
    row.policies.push(credit);
    row.premium = Math.round((row.premium + credit.written_premium) * 100) / 100;
  }
  for (const task of tasks ?? []) {
    const ids = aliases.get(alias(task.assignee));
    if (!ids || ids.size !== 1) continue;
    const id = ids.values().next().value;
    const row = id ? rows.get(id) : undefined;
    if (!row) continue;
    const due = task.due_date ? Date.parse(task.due_date) : NaN;
    const completed = Date.parse(task.completed_at);
    if (!Number.isFinite(due) || !Number.isFinite(completed)) { row.untimed!++; continue; }
    row.timed!++;
    if (completed <= due) row.onTime!++;
  }
  const sorted = [...rows.values()].sort((a, b) => a.id === null ? 1 : b.id === null ? -1
    : b.premium - a.premium || Number(b.policies.length > 0) - Number(a.policies.length > 0)
      || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  let previous: AgentPerformance | undefined;
  sorted.forEach((row, index) => {
    if (row.id !== null && row.policies.length) row.rank = previous?.premium === row.premium ? previous.rank : index + 1;
    if (row.id !== null && row.policies.length) previous = row;
  });
  return sorted;
}
