import { describe, expect, it } from 'vitest';
import { canAssignOpenLeads, visibleLeadFilter } from './open-lead-access';
import { permitsTeamRequest } from './team-request-access';

const actor = '11111111-1111-4111-8111-111111111111';
const lead = '33333333-3333-4333-8333-333333333333';
const staff = { mode: 'restricted' as const, grants: { 'leads.view': 'assigned', 'leads.open_assign': 'agency' } };
const assignedOnly = { mode: 'restricted' as const, grants: { 'leads.view': 'assigned' } };

describe('open-lead collaboration', () => {
  it('adds open leads without widening access to other agents’ closed or archived leads', () => {
    expect(visibleLeadFilter(staff, actor)).toContain('and(archived_at.is.null,status.in.(new,contacted,quoted))');
    expect(visibleLeadFilter(assignedOnly, actor)).not.toContain('status.in');
  });

  it('requires both lead access and assignment permission, without admitting broad lead endpoints', () => {
    const marketer = { mode: 'restricted' as const, grants: { 'social.view': 'agency', 'leads.open_assign': 'agency' } };
    expect(canAssignOpenLeads(marketer)).toBe(false);
    expect(permitsTeamRequest(staff, `/api/leads/${lead}/collaboration`, 'GET')).toBe(true);
    expect(permitsTeamRequest(staff, `/api/leads/${lead}/collaboration`, 'POST')).toBe(true);
    expect(permitsTeamRequest(assignedOnly, `/api/leads/${lead}/collaboration`, 'GET')).toBe(false);
    expect(permitsTeamRequest(marketer, `/api/leads/${lead}/collaboration`, 'POST')).toBe(false);
    for (const path of ['/api/leads/duplicates', '/api/leads/stats', '/api/leads/intake']) {
      expect(permitsTeamRequest(staff, path, 'GET')).toBe(false);
    }
  });
});
