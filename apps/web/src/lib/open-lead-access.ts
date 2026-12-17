import { hasTeamPermission, type RequestAccess } from './team-request-access';
import { staffRecordScope } from './staff-records';
import { mineFilter } from './record-owners';

export function canAssignOpenLeads(access: RequestAccess | undefined): boolean {
  return staffRecordScope(access, 'leads') !== null
    && (hasTeamPermission(access, 'leads.open_assign') || hasTeamPermission(access, 'leads.assign'));
}

export function visibleLeadFilter(access: RequestAccess | undefined, actor: string): string | null {
  const scope = staffRecordScope(access, 'leads');
  if (scope === 'agency') return null;
  const own = mineFilter(actor);
  return canAssignOpenLeads(access) ? `${own},and(archived_at.is.null,status.in.(new,contacted,quoted))` : own;
}
