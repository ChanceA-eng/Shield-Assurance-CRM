import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import AgencyTeamSettings from './AgencyTeamSettings';
import type { TeamMember } from '../../lib/team-settings';

vi.mock('../../context/WorkspaceNavigationContext', () => ({
  useUnsavedChanges: () => ({ confirmDiscard: () => true }),
}));

afterEach(() => vi.unstubAllGlobals());

it('server-renders the roster and add-member action without an inline permission grid', () => {
  vi.stubGlobal('React', React);
  const owner: TeamMember = { user_id: 'owner', email: 'owner@example.invalid', role: 'owner', active: true,
    team_name: null, role_title: null, direct_grants: null, setup_state: null, access_version: 1, invitation_id: null, is_test_account: false };
  const html = renderToStaticMarkup(<AgencyTeamSettings initial={{ owner: true, managerGrants: null, invitationIssue: null, activity: [], presets: [], members: [
    owner, { ...owner, user_id: 'staff', email: 'staff@example.invalid', role: 'agent', team_name: 'Sample Member', role_title: 'Renewal Coordinator',
      direct_grants: {}, setup_state: 'accepted', is_test_account: true },
  ] }} />);
  expect(html).toContain('Renewal Coordinator');
  expect(html).toContain('Add member');
  expect(html).not.toContain('Starting permissions');
  expect(html).toContain('Protected access');
  expect(html).toContain('Test account');
  expect(html.match(/>Profile<\/button>/g)).toHaveLength(2);
  expect(html).not.toContain('>Edit access</button>');
  expect(html).not.toContain('>Documents</a>');
  expect(html).not.toContain('>Send password reset</button>');
});

it('counts pending, failed and deactivated members without counting revoked invitations as deactivated', () => {
  vi.stubGlobal('React', React);
  const member: TeamMember = { user_id: 'owner', email: 'owner@example.invalid', role: 'owner', active: true,
    team_name: null, role_title: null, direct_grants: null, setup_state: null, access_version: 1, invitation_id: null, is_test_account: false };
  const html = renderToStaticMarkup(<AgencyTeamSettings initial={{ owner: true, managerGrants: null, invitationIssue: null, activity: [], presets: [], members: [
    member,
    { ...member, user_id: 'pending', role: 'agent', active: false, setup_state: 'sent' },
    { ...member, user_id: 'failed', role: 'agent', active: false, setup_state: 'delivery_failed' },
    { ...member, user_id: 'inactive', role: 'agent', active: false, setup_state: 'accepted' },
    { ...member, user_id: 'revoked', role: 'agent', active: false, setup_state: 'revoked' },
  ] }} />);
  for (const label of ['Active members', 'Awaiting setup', 'Setup issues', 'Deactivated']) {
    expect(html).toMatch(new RegExp(`${label}</span><strong[^>]*>1</strong>`));
  }
});

it('hides deactivated and revoked people from the current roster by default', () => {
  vi.stubGlobal('React', React);
  const member: TeamMember = { user_id: 'owner', email: 'owner@example.invalid', role: 'owner', active: true,
    team_name: null, role_title: null, direct_grants: null, setup_state: null, access_version: 1, invitation_id: null, is_test_account: false };
  const html = renderToStaticMarkup(<AgencyTeamSettings initial={{ owner: true, managerGrants: null, invitationIssue: null, activity: [], presets: [], members: [
    member,
    { ...member, user_id: 'former', email: 'former@example.invalid', role: 'agent', active: false, setup_state: 'accepted' },
    { ...member, user_id: 'revoked', email: 'revoked@example.invalid', role: 'agent', active: false, setup_state: 'revoked' },
  ] }} />);
  expect(html).toContain('owner@example.invalid');
  expect(html).not.toContain('former@example.invalid');
  expect(html).not.toContain('revoked@example.invalid');
  expect(html).toContain('>Deactivated</option>');
  expect(html).toContain('>Invitation revoked</option>');
});

it('organizes recent team activity into readable columns with formatted dates', () => {
  vi.stubGlobal('React', React);
  const member: TeamMember = { user_id: 'staff', email: 'staff@example.invalid', role: 'agent', active: true,
    team_name: 'Sample Member', role_title: 'Renewal Coordinator', direct_grants: {}, setup_state: 'accepted',
    access_version: 1, invitation_id: null, is_test_account: false };
  const html = renderToStaticMarkup(<AgencyTeamSettings initial={{ owner: true, managerGrants: null, invitationIssue: null,
    presets: [], members: [member], activity: [{
      id: 'event-1', created_at: '2026-11-27T12:30:00.000Z', action: 'team_profile_invited', target_id: 'staff',
    }] }} />);

  expect(html).toContain('Activity</span><span>Team member</span><span>Date</span>');
  expect(html).toContain('Setup requested');
  expect(html).toContain('About email status');
  expect(html).toContain('Member</span>staff@example.invalid');
  expect(html).not.toContain('team_profile_invited');
  expect(html).not.toContain('>2026-11-27T12:30:00.000Z<');
});
