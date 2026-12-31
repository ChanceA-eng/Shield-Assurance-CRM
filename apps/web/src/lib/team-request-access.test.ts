import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { permitsTeamRequest, readTeamRequestAccess } from './team-request-access';
import { canAccessTeamPage } from './team-page-access';
import { activeNavigationHref, navigationCategories } from '../config/navigation';
import { readStaffTeamAccess } from './staff-workspace';

describe('restricted team request authorization', () => {
  it('admits only the corresponding document operation for record-scoped lead documents', () => {
    const route = '/api/leads/11111111-1111-4111-8111-111111111111/documents';
    const viewer = { mode: 'restricted' as const, grants: { 'documents.view': 'assigned' } };
    const editor = { mode: 'restricted' as const, grants: { 'documents.edit': 'assigned' } };
    expect(permitsTeamRequest(viewer, route, 'GET')).toBe(true);
    expect(permitsTeamRequest(viewer, route, 'POST')).toBe(false);
    expect(permitsTeamRequest(editor, route, 'POST')).toBe(true);
    expect(permitsTeamRequest(editor, route, 'DELETE')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'documents.view': 'self' } }, route, 'GET')).toBe(false);
  });
  it('scopes lead collaboration and check-in task handlers to their grants', () => {
    const collaborator = { mode: 'restricted' as const, grants: { 'leads.view': 'assigned', 'leads.open_assign': 'agency' } };
    const viewer = { mode: 'restricted' as const, grants: { 'leads.view': 'assigned' } };
    const worker = { mode: 'restricted' as const, grants: { 'tasks.view': 'self', 'tasks.edit': 'self' } };
    const collaboration = '/api/leads/11111111-1111-4111-8111-111111111111/collaboration';
    expect(permitsTeamRequest(collaborator, collaboration, 'GET')).toBe(true);
    expect(permitsTeamRequest(collaborator, collaboration, 'POST')).toBe(true);
    expect(permitsTeamRequest(viewer, collaboration, 'GET')).toBe(false);
    expect(permitsTeamRequest(worker, '/api/tasks/policy-checkin', 'GET')).toBe(true);
    expect(permitsTeamRequest(worker, '/api/tasks/policy-checkin', 'POST')).toBe(true);
    expect(permitsTeamRequest(viewer, '/api/tasks/policy-checkin', 'GET')).toBe(false);
  });
  it('passes legacy workspace access while failing closed on absent or invalid headers', () => {
    expect(readStaffTeamAccess(JSON.stringify({ mode: 'legacy' }))).toEqual({ mode: 'legacy' });
    expect(readStaffTeamAccess(null)).toEqual({ mode: 'restricted', grants: {} });
    expect(readStaffTeamAccess(JSON.stringify({ mode: 'other' }))).toEqual({ mode: 'restricted', grants: {} });
  });
  it('scopes Retention and search to their required record grants', () => {
    const assigned = { mode: 'restricted' as const, grants: { 'accounts.view': 'agency', 'policies.view': 'assigned' } };
    const lead = { mode: 'restricted' as const, grants: { 'leads.view': 'assigned' } };
    expect(canAccessTeamPage(assigned, '/opportunities')).toBe(true);
    expect(canAccessTeamPage(lead, '/opportunities')).toBe(false);
    expect(permitsTeamRequest(assigned, '/api/retention', 'GET')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/retention', 'POST')).toBe(false);
    expect(permitsTeamRequest(lead, '/api/retention', 'GET')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: {} }, '/api/search', 'GET')).toBe(false);
    expect(permitsTeamRequest(assigned, '/api/search', 'GET')).toBe(true);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'tasks.view': 'self' } }, '/api/search', 'GET')).toBe(true);
  });
  it('only admits scoped quote intake for the corresponding policy permission', () => {
    const viewer = { mode: 'restricted' as const, grants: { 'policies.view': 'assigned' } };
    const editor = { mode: 'restricted' as const, grants: { 'policies.edit': 'assigned' } };
    const route = '/api/clients/c71bc0f5-a3df-4b9c-9a7c-5d4f7c24a3ce/quote-intake';
    expect(permitsTeamRequest(viewer, route, 'GET')).toBe(true);
    expect(permitsTeamRequest(viewer, route, 'POST')).toBe(false);
    expect(permitsTeamRequest(editor, route, 'POST')).toBe(true);
    expect(permitsTeamRequest(editor, route, 'PATCH')).toBe(true);
    expect(permitsTeamRequest(editor, route, 'GET')).toBe(false);
  });
  it('allows address autocomplete for lead or account editors', () => {
    const route = '/api/leads/intake/address';
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'leads.edit': 'agency' } }, route, 'POST')).toBe(true);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'accounts.edit': 'agency' } }, route, 'POST')).toBe(true);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'accounts.view': 'agency' } }, route, 'POST')).toBe(false);
  });
  it('allows carrier launchers for active staff and reserves configuration for integration managers', () => {
    const agent = { mode: 'restricted' as const, grants: {} };
    const manager = { mode: 'restricted' as const, grants: { 'integrations.manage': 'agency' } };
    expect(permitsTeamRequest(agent, '/api/carrier-portals', 'GET')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/carrier-portals', 'POST')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/website-admin/sso', 'POST')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/carrier-portals/platform/documents', 'POST')).toBe(false);
    expect(permitsTeamRequest(manager, '/api/carrier-portals/platform/documents', 'POST')).toBe(true);
    expect(canAccessTeamPage(manager, '/settings', 'tab=carriers')).toBe(true);
    expect(canAccessTeamPage(agent, '/settings', 'tab=carriers')).toBe(false);
  });
  it('allows personal Gmail access and record-scoped linking without granting shared sync', () => {
    const viewer = { mode: 'restricted' as const, grants: {} };
    const sender = { mode: 'restricted' as const, grants: { 'messages.send': 'assigned' } };
    for (const [path, method] of [['/api/gmail', 'GET'], ['/api/gmail', 'DELETE'],
      ['/api/gmail/connect', 'POST'], ['/api/gmail/callback', 'GET'], ['/api/gmail/private', 'GET']]) {
      expect(permitsTeamRequest(viewer, path, method)).toBe(true);
    }
    expect(permitsTeamRequest(viewer, '/api/gmail/private', 'POST')).toBe(false);
    expect(permitsTeamRequest(sender, '/api/gmail/private', 'POST')).toBe(true);
    expect(permitsTeamRequest(viewer, '/api/gmail/private/send', 'POST')).toBe(false);
    expect(permitsTeamRequest(sender, '/api/gmail/private/send', 'POST')).toBe(true);
    expect(permitsTeamRequest(sender, '/api/gmail/private/send', 'GET')).toBe(false);
    expect(permitsTeamRequest(sender, '/api/gmail/sync', 'POST')).toBe(false);
  });
  it('lets agents manage their own signature settings but reserves the shared design for agency managers', () => {
    const agent = { mode: 'restricted' as const, grants: {} };
    const manager = { mode: 'restricted' as const, grants: { 'agency.manage': 'agency' } };
    expect(permitsTeamRequest(agent, '/api/account/signature-settings', 'GET')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/account/signature-settings', 'PATCH')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/account/address', 'GET')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/account/address', 'PATCH')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/account/signature-document', 'POST')).toBe(true);
    expect(permitsTeamRequest(agent, '/api/settings/agency-signature', 'PUT')).toBe(false);
    expect(permitsTeamRequest(manager, '/api/settings/agency-signature', 'PUT')).toBe(true);
  });
  it('allows assigned senders to configure only their own sender profile', () => {
    const sender = { mode: 'restricted' as const, grants: { 'messages.send': 'assigned' } };
    const viewer = { mode: 'restricted' as const, grants: { 'messages.view': 'agency' } };
    expect(permitsTeamRequest(sender, '/api/agency', 'GET')).toBe(true);
    expect(permitsTeamRequest(sender, '/api/agency', 'PUT')).toBe(true);
    expect(permitsTeamRequest(sender, '/api/agency/sender', 'GET')).toBe(true);
    expect(permitsTeamRequest(sender, '/api/agency', 'GET', 'team=true')).toBe(false);
    expect(permitsTeamRequest(sender, '/api/agency/outreach', 'GET')).toBe(false);
    expect(permitsTeamRequest(viewer, '/api/agency', 'PUT')).toBe(false);
  });
  it('admits delegated Team administrators only to the checked Team handler, not unrelated settings APIs', () => {
    const manager = { mode: 'restricted' as const, grants: { 'team.manage': 'agency' } };
    expect(permitsTeamRequest(manager, '/settings', 'GET')).toBe(true);
    expect(permitsTeamRequest(manager, '/api/agency', 'POST')).toBe(true);
    expect(permitsTeamRequest(manager, '/api/agency', 'GET', 'team=true')).toBe(true);
    expect(permitsTeamRequest(manager, '/api/settings/outreach', 'POST')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: {} }, '/api/agency', 'POST')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'integrations.manage': 'agency' } }, '/settings', 'GET', 'tab=integrations')).toBe(true);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'integrations.manage': 'agency' } }, '/settings', 'GET')).toBe(false);
  });

  it('uses the selected record type and operation grant for assignments and contact preferences', () => {
    const assigned = { mode: 'restricted' as const, grants: {
      'leads.view': 'assigned', 'leads.edit': 'assigned', 'leads.assign': 'agency',
      'accounts.view': 'assigned', 'accounts.edit': 'assigned',
    } };
    expect(permitsTeamRequest(assigned, '/api/agency/assignment', 'GET', 'record_type=lead')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/agency/assignment', 'GET', 'record_type=client')).toBe(false);
    expect(permitsTeamRequest(assigned, '/api/agency', 'PATCH')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/record-contact-preference', 'GET', 'type=lead')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/record-contact-preference', 'GET', 'type=client')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/record-contact-preference', 'PUT')).toBe(true);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'leads.view': 'assigned' } },
      '/api/record-contact-preference', 'PUT')).toBe(false);
  });

  it('lets only members who see the whole book and can edit claim unassigned records', () => {
    const claim = (grants: Record<string, string>): boolean => permitsTeamRequest({ mode: 'restricted', grants }, '/api/agency/claim', 'POST');
    expect(claim({ 'leads.view': 'agency', 'leads.edit': 'assigned' })).toBe(true);
    expect(claim({ 'accounts.view': 'agency', 'accounts.edit': 'agency' })).toBe(true);
    expect(claim({ 'leads.view': 'assigned', 'leads.edit': 'assigned' })).toBe(false);
    expect(claim({ 'leads.view': 'agency' })).toBe(false);
    expect(claim({})).toBe(false);
  });
  const memberId = 'c71bc0f5-a3df-4b9c-9a7c-5d4f7c24a3ce';
  it('lets a reviewer read marketing content without editing, dispatching, or accessing customer data', () => {
    const reviewer = { mode: 'restricted' as const, grants: { 'social.view': 'agency' } };
    expect(permitsTeamRequest(reviewer, '/api/social-marketing/drafts', 'GET')).toBe(true);
    expect(permitsTeamRequest(reviewer, '/api/social-marketing/media', 'POST')).toBe(false);
    for (const [path, method] of [
      ['/api/social-marketing/engine', 'POST'], ['/api/clients/directory', 'GET'],
      ['/api/clients/example/files/example/download', 'GET'], ['/api/shell', 'GET'],
      ['/api/notifications', 'GET'], ['/api/metrics/home', 'GET'],
    ]) expect(permitsTeamRequest(reviewer, path, method)).toBe(false);
  });

  it('admits editors and approvers to the review handler, but not read-only users', () => {
    for (const grants of [{ 'social.edit': 'agency' }, { 'social.approve': 'agency' }]) {
      expect(permitsTeamRequest({ mode: 'restricted', grants }, '/api/social-marketing/reviews', 'POST')).toBe(true);
    }
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'social.view': 'agency' } }, '/api/social-marketing/reviews', 'POST')).toBe(false);
  });

  it('lets the Marketing starting grants use content and social drafts without customer or publishing access', () => {
    const marketing = { mode: 'restricted' as const, grants: {
      'dashboard.view': 'assigned', 'content.view': 'agency', 'content.edit': 'agency',
      'social.view': 'agency', 'social.edit': 'agency',
    } };
    for (const [path, method] of [
      ['/api/dashboard', 'GET'], ['/api/sales-templates', 'GET'], ['/api/sales-templates', 'PATCH'],
      ['/api/social-marketing/drafts', 'GET'], ['/api/social-marketing/drafts', 'POST'],
      ['/api/social-marketing/media', 'POST'], ['/api/social-marketing/reviews', 'POST'],
    ]) expect(permitsTeamRequest(marketing, path, method), `${method} ${path}`).toBe(true);
    for (const path of ['/api/clients/directory', '/api/communication/inbox', '/api/social-marketing/engine',
      '/api/social-marketing/connections']) {
      expect(permitsTeamRequest(marketing, path, path.includes('social-marketing') ? 'POST' : 'GET'), path).toBe(false);
    }
    expect(canAccessTeamPage(marketing, '/templates')).toBe(true);
    expect(canAccessTeamPage(marketing, '/communication/social')).toBe(true);
  });

  it('only admits record-scoped conversation actions for assigned message access', () => {
    const assigned = { mode: 'restricted' as const, grants: {
      'messages.view': 'assigned', 'messages.send': 'assigned', 'leads.view': 'assigned', 'accounts.view': 'assigned',
    } };
    expect(permitsTeamRequest(assigned, '/api/communication-log', 'GET')).toBe(true);
    expect(permitsTeamRequest(assigned, `/api/leads/${memberId}/conversation`, 'GET')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/communication/inbox', 'GET')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/communication-log/mark-read', 'POST')).toBe(false);
    expect(permitsTeamRequest(assigned, '/api/communication-log', 'PATCH')).toBe(true);
    expect(canAccessTeamPage(assigned, '/communication')).toBe(true);
    expect(permitsTeamRequest(assigned, '/api/communication-log', 'POST')).toBe(true);
  });

  it('does not expose unscoped message helpers when customer record access is narrower', () => {
    const mixed = { mode: 'restricted' as const, grants: { 'messages.view': 'agency', 'messages.send': 'agency', 'leads.view': 'assigned', 'accounts.view': 'assigned' } };
    for (const [path, method] of [
      ['/api/communication-log/delivery', 'GET'], ['/api/communication-log/unread', 'GET'],
      ['/api/communication-log/mark-read', 'POST'], ['/api/communication/scheduled', 'GET'],
      ['/api/scheduled-messages', 'POST'], ['/api/gmail/threads', 'GET'],
    ]) expect(permitsTeamRequest(mixed, path, method)).toBe(false);
    expect(permitsTeamRequest(mixed, '/api/communication-log', 'GET')).toBe(true);
    expect(permitsTeamRequest(mixed, '/api/communication-log', 'POST')).toBe(true);
  });

  it('opens the template workspace only with reusable content access', () => {
    expect(canAccessTeamPage({ mode: 'restricted', grants: { 'content.view': 'agency' } }, '/templates')).toBe(true);
    expect(canAccessTeamPage({ mode: 'restricted', grants: { 'social.view': 'agency' } }, '/templates')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'content.view': 'agency' } }, '/api/sales-templates', 'GET')).toBe(true);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'content.view': 'agency' } }, '/api/sales-templates', 'PATCH')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'content.edit': 'agency' } }, '/api/sales-templates', 'PATCH')).toBe(true);
    expect(navigationCategories.flatMap((category) => category.sections?.flatMap((section) => section.items) ?? [])
      .filter((item) => item.href === '/templates')).toHaveLength(0);
  });

  it('lets active staff read the agency time zone without opening agency settings', () => {
    const member = { mode: 'restricted' as const, grants: { 'tasks.view': 'self' } };
    expect(permitsTeamRequest(member, '/api/agency/time-zone', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/api/agency/time-zone', 'POST')).toBe(false);
    expect(permitsTeamRequest(member, '/api/agency/sender', 'GET')).toBe(false);
    expect(permitsTeamRequest(member, '/api/agency/outreach', 'GET')).toBe(false);
  });

  it('does not silently allow unverified CRM routes based on broad or assigned grants', () => {
    const member = { mode: 'restricted' as const, grants: { 'accounts.view': 'assigned', 'documents.view': 'agency' } };
    expect(permitsTeamRequest(member, '/api/clients', 'GET')).toBe(false);
    expect(permitsTeamRequest(member, '/api/unclassified', 'GET')).toBe(false);
    expect(permitsTeamRequest(member, '/api/account', 'GET')).toBe(true);
  });

  it('lets restricted members reach their own sales submissions without opening reports or policies', () => {
    const member = { mode: 'restricted' as const, grants: {} };
    expect(canAccessTeamPage(member, '/sales-credits')).toBe(true);
    expect(permitsTeamRequest(member, '/api/sales-credit-requests', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/api/sales-credit-requests', 'POST')).toBe(true);
    expect(permitsTeamRequest(member, '/api/sales-credit-requests', 'PATCH')).toBe(true);
    expect(canAccessTeamPage(member, '/reports')).toBe(false);
    expect(permitsTeamRequest(member, '/api/policies', 'GET')).toBe(false);
  });

  it('grants training and personal progress without exposing the course editor or other knowledge APIs', () => {
    const member = { mode: 'restricted' as const, grants: { 'knowledge.view': 'agency' } };
    expect(permitsTeamRequest(member, '/learning', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/learning/module/1/assessment', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/learning/course-builder', 'GET')).toBe(false);
    expect(permitsTeamRequest(member, '/api/learning/progress/update', 'POST')).toBe(true);
    expect(permitsTeamRequest(member, '/api/learning/static-assessments/1', 'POST')).toBe(true);
    expect(permitsTeamRequest(member, '/api/learning/courses/create', 'POST')).toBe(false);
    expect(permitsTeamRequest(member, '/api/learning/snapshots/list', 'GET')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: {} }, '/learning', 'GET')).toBe(false);
  });

  it('admits only account document reads to the scoped handlers', () => {
    const member = { mode: 'restricted' as const, grants: { 'accounts.view': 'assigned', 'documents.view': 'agency' } };
    expect(permitsTeamRequest(member, '/api/clients/example/files', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/api/clients/example/files/example/download', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/api/clients/example/files', 'POST')).toBe(false);
    expect(permitsTeamRequest(member, '/api/questionnaires/files/example', 'GET')).toBe(false);
  });

  it('applies page and API grants at the selected scope without opening agency-wide surfaces', () => {
    const taskMember = { mode: 'restricted' as const, grants: { 'tasks.view': 'self', 'tasks.edit': 'self' } };
    expect(canAccessTeamPage(taskMember, '/tasks')).toBe(true);
    expect(canAccessTeamPage(taskMember, '/workday')).toBe(false);
    expect(permitsTeamRequest(taskMember, '/api/tasks', 'GET')).toBe(true);
    expect(permitsTeamRequest(taskMember, '/api/metrics/tasks', 'GET')).toBe(false);
    expect(permitsTeamRequest(taskMember, '/api/tasks/bulk-reschedule', 'PATCH')).toBe(false);

    const assigned = { mode: 'restricted' as const, grants: { 'leads.view': 'assigned', 'leads.edit': 'assigned' } };
    expect(canAccessTeamPage(assigned, '/leads')).toBe(true);
    expect(canAccessTeamPage(assigned, '/reports')).toBe(false);
    expect(permitsTeamRequest(assigned, '/api/leads', 'GET')).toBe(false);
    expect(permitsTeamRequest(assigned, '/api/leads/example', 'GET')).toBe(false);
  });

  it('opens shared appointments to members without granting provider or team administration', () => {
    const member = { mode: 'restricted' as const, grants: {} };
    expect(canAccessTeamPage(member, '/scheduler')).toBe(true);
    expect(permitsTeamRequest(member, '/api/events', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/api/events', 'POST')).toBe(true);
    expect(permitsTeamRequest(member, '/api/events/123/sync', 'POST')).toBe(true);
    expect(permitsTeamRequest(member, '/api/events/123/confirmation', 'POST')).toBe(true);
    expect(permitsTeamRequest(member, '/api/events/123/history', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/api/calendar/team', 'GET')).toBe(true);
    expect(permitsTeamRequest(member, '/api/calendar/team', 'PATCH')).toBe(true);
    expect(permitsTeamRequest(member, '/api/agency', 'GET', 'team=true')).toBe(false);
    expect(permitsTeamRequest(member, '/api/google-calendar/freebusy', 'GET')).toBe(false);
    expect(permitsTeamRequest({ mode: 'restricted', grants: { 'calendar.view': 'self' } }, '/api/events', 'POST')).toBe(true);
  });

  it('opens the dashboard to all members without exposing legacy aggregate APIs', () => {
    const marketing = { mode: 'restricted' as const, grants: { 'social.view': 'agency' } };
    expect(canAccessTeamPage(marketing, '/')).toBe(true);
    expect(permitsTeamRequest(marketing, '/api/dashboard', 'GET')).toBe(true);
    const dashboardOnly = { mode: 'restricted' as const, grants: { 'dashboard.view': 'agency' } };
    for (const path of ['/api/metrics/home', '/api/briefing', '/api/recent']) {
      expect(permitsTeamRequest(dashboardOnly, path, 'GET')).toBe(false);
    }
    expect(permitsTeamRequest({ mode: 'restricted', grants: {
      'dashboard.view': 'agency', 'leads.view': 'agency', 'accounts.view': 'agency', 'policies.view': 'agency',
    } }, '/api/metrics/home', 'GET')).toBe(true);
  });

  it.each([{ code: '42501', status: 403 }, { code: 'PGRST202', status: 404 }])(
    'does not grant legacy access when the authorization RPC fails with $code', async ({ code, status }) => {
      const db = createClient('https://example.supabase.co', 'test-key', {
        auth: { persistSession: false },
        global: { fetch: async (input) => String(input).includes('/agency_members')
          ? Response.json([]) : Response.json({ code }, { status }) },
      });
      await expect(readTeamRequestAccess(db, memberId)).rejects.toThrow('Team authorization is unavailable');
    },
  );

  it('preserves verified owner access during a missing migration or stale schema cache', async () => {
    const db = createClient('https://example.supabase.co', 'test-key', {
      auth: { persistSession: false },
      global: { fetch: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/rpc/team_request_access')) return Response.json({ code: 'PGRST202' }, { status: 404 });
        expect(url.pathname).toBe('/rest/v1/agency_members');
        expect(url.searchParams.get('user_id')).toBe(`eq.${memberId}`);
        expect(url.searchParams.get('role')).toBe('eq.owner');
        expect(url.searchParams.get('active')).toBe('eq.true');
        return Response.json([{ user_id: memberId }]);
      } },
    });
    await expect(readTeamRequestAccess(db, memberId)).resolves.toEqual({ mode: 'legacy', verifiedOwnerFallback: true });
  });
});
