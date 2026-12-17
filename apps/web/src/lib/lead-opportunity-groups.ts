import type { LeadOpportunity } from './lead-opportunities';

export function groupLeadOpportunities(opportunities: LeadOpportunity[]): LeadOpportunity[][] {
  const groups = new Map<string, LeadOpportunity[]>();
  for (const opportunity of opportunities) {
    const key = opportunity.accessible_account ? `account:${opportunity.accessible_account.id}` : `lead:${opportunity.lead_id}`;
    const group = groups.get(key) ?? [];
    group.push(opportunity);
    groups.set(key, group);
  }
  return [...groups.values()];
}
