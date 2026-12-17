import { test, ownerTest, managerTest, expect } from './workspace-fixtures';
import { BUILT_IN_AUTOMATION_DEFAULTS, DEFAULT_OPPORTUNITY_SETTINGS, DEFAULT_OUTREACH_SENDER } from '@crm/shared';
import type { TeamAccess } from '@crm/shared';
import type { TeamMember, TeamSettingsData } from '../src/lib/team-settings';

const owner = { user_id: 'cf98e001-b31a-4fbc-9eba-31ac9215d439', email: 'owner@example.invalid', role: 'owner', active: true,
  role_title: null, team_name: null, direct_grants: null, setup_state: null, access_version: 1, invitation_id: null };
const teamResponse = (members: object[]) => ({ owner: true, managerGrants: null, members, presets: [], invitationIssue: null, activity: [] });

ownerTest('dragging a signature block across columns moves it without inserting its ID', async ({ page, settingsOwner }) => {
  void settingsOwner;
  const style = { color: '#263238', background: '#ffffff', padding: 12, border: 0, radius: 0, align: 'left' as const };
  const signature = { body: 'Agency', revision: 1, rows: [{ id: 'row', background: '#ffffff', columns: [[
    { ...style, id: 'body', type: 'body' },
    { ...style, id: 'image', type: 'image', url: 'https://example.invalid/logo.png', alt: 'Logo' },
  ], [{
    ...style, id: 'text', type: 'text', document: { type: 'doc', content: [{ type: 'paragraph',
      content: [{ type: 'text', text: 'Signature details' }] }] },
  }]] }] };
  await page.route('**/api/settings/agency-signature', (route) => route.fulfill({ json: { signature } }));
  await page.route('**/api/settings/outreach', (route) => route.fulfill({ json: {
    settings: { approval_mode: true, daily_send_cap: 20, send_window_start: 8, send_window_end: 17,
      timezone: 'America/Phoenix', sender_profile: DEFAULT_OUTREACH_SENDER }, revision: 1, sender_options: {},
  } }));
  await page.route('https://example.invalid/logo.png', (route) => route.fulfill({ status: 200, contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL1WQAAAABJRU5ErkJggg==', 'base64') }));
  await page.goto('/settings?tab=automation&section=sender');
  const canvas = page.getByLabel('Editable email canvas');
  const textBlock = canvas.getByRole('group', { name: 'text', exact: true });
  await textBlock.click();
  const editor = textBlock.getByRole('textbox', { name: 'Text', exact: true });
  await editor.click();
  await canvas.getByLabel('Drag text').dragTo(editor);
  await expect(editor).toHaveText('Signature details');
  const secondColumn = await canvas.getByLabel('Row 1 column 2').boundingBox();
  if (!secondColumn) throw new Error('Second signature column is not visible.');
  await canvas.getByLabel('Drag image').dragTo(canvas.getByLabel('Row 1 column 2'), {
    targetPosition: { x: secondColumn.width * 0.75, y: Math.max(1, secondColumn.height - 4) },
  });
  await expect(canvas.getByLabel('Row 1 column 1').getByRole('img', { name: 'Logo' })).toHaveCount(0);
  await expect(canvas.getByLabel('Row 1 column 2').getByRole('img', { name: 'Logo' })).toBeVisible();
  await expect(canvas.getByText('Signature details')).toBeVisible();
  await expect(canvas).not.toContainText('block:');
  await textBlock.focus();
  await expect(editor).toBeVisible();
  await page.evaluate(() => {
    const source = document.createElement('div');
    source.id = 'external-text-drag'; source.draggable = true; source.textContent = 'External text';
    source.style.cssText = 'position:fixed;top:2px;left:2px;width:100px;height:24px;z-index:10000;background:white';
    source.addEventListener('dragstart', (event) => event.dataTransfer?.setData('text/plain', 'External text'));
    document.body.appendChild(source);
  });
  await page.locator('#external-text-drag').dragTo(editor);
  await expect(editor).toContainText('External text');
});

ownerTest('agency signature canvas edits, spaces and resolves formatted tags', async ({ page, settingsOwner }) => {
  void settingsOwner;
  const style = { color: '#263238', background: '#ffffff', padding: 12, border: 0, radius: 0, align: 'left' as const };
  let signature = { body: 'Agency name', revision: 1, rows: [{ id: 'row', background: '#ffffff', columns: [[
    { ...style, id: 'body', type: 'body', height: 100 },
    { ...style, id: 'divider', type: 'divider' },
    { ...style, id: 'text', type: 'text', document: { type: 'doc', content: [{ type: 'paragraph',
      content: [{ type: 'text', text: 'Contact: ' }] }] } },
  ]] }] };
  await page.route('**/api/settings/agency-signature', async (route) => {
    if (route.request().method() === 'PUT') signature = { ...route.request().postDataJSON(), revision: signature.revision + 1 };
    await route.fulfill({ json: { signature } });
  });
  await page.route('**/api/settings/outreach', (route) => route.fulfill({ json: {
    settings: { approval_mode: true, daily_send_cap: 20, send_window_start: 8, send_window_end: 17,
      timezone: 'America/Phoenix', sender_profile: DEFAULT_OUTREACH_SENDER }, revision: 1, sender_options: {},
  } }));
  await page.goto('/settings?tab=automation&section=sender');
  const canvas = page.getByLabel('Editable email canvas');
  const divider = canvas.getByRole('group', { name: 'divider', exact: true });
  await divider.click();
  await expect(page.getByRole('toolbar', { name: 'Item tools' })).toHaveCount(0);
  const before = (await divider.locator('hr').boundingBox())!;
  const handle = (await divider.getByLabel('Drag to move up or down').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - 100, { steps: 6 });
  await page.mouse.up();
  const after = (await divider.locator('hr').boundingBox())!;
  expect(before.y - after.y).toBeGreaterThanOrEqual(70);
  await divider.focus(); await divider.press('Control+z');
  expect(Math.abs((await divider.locator('hr').boundingBox())!.y - before.y)).toBeLessThan(2);
  await divider.focus(); await divider.press('Control+Shift+z');
  await canvas.getByRole('group', { name: 'text', exact: true }).click();
  const text = canvas.getByRole('textbox', { name: 'Text', exact: true });
  const formatting = page.getByRole('toolbar', { name: 'Text formatting' });
  await expect(formatting).toBeVisible();
  await text.click(); await text.press('Control+a');
  await formatting.getByRole('button', { name: 'Bold' }).click();
  await expect(text.locator('strong')).toHaveText('Contact: ');
  await text.press('End');
  await page.getByRole('button', { name: 'Reply email', exact: true }).click();
  await expect(text).toContainText('Contact: {{agent_email}}');
  await page.getByRole('button', { name: 'Save signature' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Agency signature saved.' })).toBeVisible();
  await page.reload();
  await expect(canvas.getByText('Contact: {{agent_email}}')).toBeVisible();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.frameLocator('iframe[title="Email design preview"]').getByText('Contact: agent@example.com')).toBeVisible();
});

ownerTest('signature canvas keeps content on the left and selected controls at the top', async ({ page, settingsOwner }) => {
  void settingsOwner;
  const signature = { body: 'Agency', revision: 1, rows: [{ id: 'row', background: '#ffffff', columns: [[
    { id: 'body', type: 'body', color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' },
  ]] }] };
  await page.route('**/api/settings/agency-signature', (route) => route.fulfill({ json: { signature } }));
  await page.route('**/api/settings/outreach', (route) => route.fulfill({ json: {
    settings: { approval_mode: true, daily_send_cap: 20, send_window_start: 8, send_window_end: 17,
      timezone: 'America/Phoenix', sender_profile: DEFAULT_OUTREACH_SENDER }, revision: 1, sender_options: {},
  } }));
  await page.goto('/settings?tab=automation&section=sender');
  const canvas = page.getByLabel('Editable email canvas');
  const palette = page.getByRole('complementary', { name: 'Email builder tools' });
  await expect(palette.getByRole('button', { name: 'Divider', exact: true })).toBeVisible();
  await palette.getByRole('button', { name: '2 columns' }).click();
  await expect(canvas.getByLabel('Row 2 column 2')).toBeVisible();
  const rowTools = canvas.getByRole('toolbar', { name: 'Row tools' });
  await rowTools.getByRole('button', { name: 'Add column' }).click();
  await expect(canvas.getByLabel('Row 2 column 3')).toBeVisible();
  await expect(rowTools.getByRole('button', { name: 'Add column' })).toBeDisabled();
  await palette.getByRole('button', { name: 'Divider', exact: true }).click();
  await expect(canvas.getByLabel('Row 2 column 3').getByRole('group', { name: 'divider' })).toBeVisible();
  await canvas.getByLabel('Row 2 column 3').getByRole('group', { name: 'divider' }).click();
  const blockTools = canvas.getByRole('toolbar', { name: 'divider tools' });
  await blockTools.getByTitle('Settings').click();
  await expect(blockTools.getByLabel('Line color')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(blockTools.getByLabel('Line color')).not.toBeVisible();
  await canvas.getByLabel('Row 2 column 1').getByRole('button', { name: 'Drop content here' }).click();
  await expect(canvas.getByRole('toolbar', { name: 'divider tools' })).toHaveCount(0);
  await canvas.getByRole('toolbar', { name: 'Row tools' }).getByLabel('Row style').click();
  await expect(canvas.getByLabel('Selected column')).toHaveValue(/:0$/);
  await page.setViewportSize({ width: 390, height: 700 });
  await page.getByRole('button', { name: 'Show tools' }).click();
  await expect(palette.getByRole('button', { name: 'Text', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show canvas' }).click();
  await expect(canvas).toBeVisible();
});

ownerTest('sender settings show a stable heading during loading and offer retry after failure', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let release!: () => void, reads = 0, fail = true;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/settings/outreach', async (route) => {
    reads++;
    if (fail) {
      await pending;
      return route.fulfill({ status: 503, json: { message: 'Sender settings unavailable.' } });
    }
    return route.fulfill({ json: { settings: { approval_mode: true, daily_send_cap: 20, send_window_start: 8,
      send_window_end: 17, timezone: 'America/Phoenix', sender_profile: { ...DEFAULT_OUTREACH_SENDER, agency: 'Sample Agency' } },
      revision: 1, sender_options: {} } });
  });
  await page.goto('/settings?tab=automation&section=sender');
  await expect(page.getByRole('heading', { name: 'AI writing profile' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load outreach settings' })).toHaveCount(0);
  await expect.poll(() => reads).toBeGreaterThan(0);
  release();
  await expect(page.getByRole('alert').filter({ hasText: 'Sender settings unavailable.' })).toBeVisible();
  const failedReads = reads;
  fail = false;
  await page.getByRole('button', { name: 'Retry loading outreach settings' }).click();
  await expect(page.getByLabel('Agency name')).toHaveValue('Sample Agency');
  expect(reads).toBeGreaterThan(failedReads);
});

ownerTest('Settings switches without server reloads, retains drafts and cached data, and supports browser Back', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let teamReads = 0;
  const serverNavigations: string[] = [];
  await page.route('**/api/agency?team=true', async (route) => {
    teamReads++;
    await route.fulfill({ json: teamResponse([owner]) });
  });
  const shellLoaded = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/shell');
  await page.goto('/settings');
  await shellLoaded;
  await expect(page.getByRole('tab', { name: 'Team', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Protected access', { exact: true }).first()).toBeVisible();
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/settings' && (request.isNavigationRequest() || request.headers().rsc === '1')) serverNavigations.push(request.url());
  });
  await page.getByRole('tab', { name: 'Marketing permission', exact: true }).click();
  await page.getByLabel('Recipient email', { exact: true }).fill('draft@example.invalid');
  await page.getByRole('tab', { name: 'Team', exact: true }).click();
  await expect(page.getByText('Protected access', { exact: true }).first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Marketing permission', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Recipient email', { exact: true })).toHaveValue('draft@example.invalid');
  await page.goForward();
  await expect(page.getByRole('tab', { name: 'Team', exact: true })).toHaveAttribute('aria-selected', 'true');
  expect(teamReads).toBe(0);
  expect(serverNavigations).toEqual([]);
});

ownerTest('email, integration and automation settings load before their tabs are opened and stay loaded', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let emailReads = 0, integrationReads = 0, automationReads = 0;
  await page.route('**/api/settings/automation', (route) => {
    automationReads++;
    return route.fulfill({ json: { revision: 1, configuration: { automation: BUILT_IN_AUTOMATION_DEFAULTS } } });
  });
  await page.route('**/api/settings/email', (route) => {
    emailReads++;
    return route.fulfill({ json: { sender: 'sender@example.invalid', replyTo: '', domainStatus: 'verified', sendingEnabled: true,
      issues: [], replyReady: false, inboundAddress: '', openTracking: false, latestTest: null } });
  });
  await page.route('**/api/settings/integrations?**', (route) => {
    integrationReads++;
    return route.fulfill({ json: { integrations: [
      { id: 'database', name: 'CRM database', state: 'healthy', detail: 'Connected and responding.' },
      { id: 'gmail', name: 'Agent Gmail', state: 'configured', detail: 'No mailbox connected.' },
      { id: 'openai', name: 'AI assistance', state: 'configured', detail: 'Configured.' },
      { id: 'resend', name: 'Email delivery', state: 'healthy', detail: 'Verified.' },
    ] } });
  });
  await page.goto('/settings?tab=team');
  await expect.poll(() => emailReads > 0 && integrationReads > 0 && automationReads > 0).toBe(true);
  await page.getByRole('tab', { name: 'Automation & Outreach' }).click();
  await expect(page.getByRole('navigation', { name: 'Automation sections' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit', exact: false }).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Integrations' }).click();
  await expect(page.getByText('Connected and responding.')).toBeVisible();
  await page.getByRole('tab', { name: 'Email', exact: true }).click();
  await expect(page.getByText('sender@example.invalid', { exact: true })).toBeVisible();
  const readsAfterLoading = [emailReads, integrationReads, automationReads];
  await page.getByRole('tab', { name: 'Integrations' }).click();
  await page.getByRole('tab', { name: 'Email', exact: true }).click();
  await page.getByRole('tab', { name: 'Automation & Outreach' }).click();
  expect([emailReads, integrationReads, automationReads]).toEqual(readsAfterLoading);
});

managerTest('Invitation dialog preserves a failed draft, retries and refreshes the member list', async ({ page }) => {
  const members: object[] = [owner];
  const invitations: unknown[] = [];
  await page.route('**/api/agency**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/agency') return route.fallback();
    if (url.searchParams.has('profile')) return route.fulfill({ json: { name: 'New Member', phone: null, address: null, version: 1 } });
    if (route.request().method() === 'POST') {
      invitations.push(route.request().postDataJSON());
      if (invitations.length === 1) return route.fulfill({ status: 503, json: { message: 'Invitation service unavailable. Try again.' } });
      members.push({ ...owner, user_id: 'cf98e001-b31a-4fbc-9eba-31ac9215d440', email: 'new-agent@example.invalid', role: 'agent',
        role_title: 'Renewal Coordinator', team_name: 'New Member', active: false, setup_state: 'sent', direct_grants: { 'leads.view': 'assigned' } });
      return route.fulfill({ status: 201, json: { ok: true } });
    }
    return route.fulfill({ json: teamResponse(members) });
  });
  await page.goto('/settings?tab=team');
  await page.getByRole('button', { name: 'Add member', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Add team member' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('New Member');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('new-agent@example.invalid');
  await page.getByRole('textbox', { name: 'Role title', exact: true }).fill('Renewal Coordinator');
  await expect(page.getByRole('checkbox', { name: 'View leads', exact: true })).not.toBeChecked();
  await page.getByRole('checkbox', { name: 'View leads', exact: true }).check();
  await page.getByRole('button', { name: 'Review access', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Invitation review' })).toContainText('View leads — Assigned only');
  const send = page.getByRole('button', { name: 'Send invite', exact: true });
  await send.click();
  await expect(page.getByText('Invitation service unavailable. Try again.', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Invitation review' })).toContainText('new-agent@example.invalid');
  await send.click();
  await expect(page.getByRole('dialog', { name: 'Add team member' })).toHaveCount(0);
  await expect(page.getByText('new-agent@example.invalid', { exact: true })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'new-agent@example.invalid' });
  await expect(row.getByRole('button', { name: 'Profile' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Edit access' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Profile' }).click();
  const profile = page.getByRole('dialog', { name: 'Member profile' });
  await profile.getByRole('button', { name: 'Access', exact: true }).click();
  await profile.getByRole('button', { name: 'Edit access', exact: true }).click();
  await expect(profile.getByRole('button', { name: 'Save access' })).toBeVisible();
  expect(invitations).toEqual(Array(2).fill({ action: 'invite', full_name: 'New Member', email: 'new-agent@example.invalid',
    role_title: 'Renewal Coordinator', grants: { 'leads.view': 'assigned' } }));
});

ownerTest('Team keeps member access, security and documents in one profile', async ({ page, settingsOwner }) => {
  void settingsOwner;
  const memberId = 'cf98e001-b31a-4fbc-9eba-31ac9215d440';
  const member = { ...owner, user_id: memberId, email: 'member@example.invalid', role: 'agent', team_name: 'Sample Member',
    role_title: 'Producer', direct_grants: { 'leads.view': 'assigned' }, setup_state: 'accepted', is_test_account: false };
  await page.route((url) => url.pathname === '/api/agency', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/agency') return route.fallback();
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toMatchObject({ action: 'edit', user_id: memberId, role_title: 'Coordinator', version: 1 });
      member.role_title = 'Coordinator';
      member.access_version = 2;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.searchParams.has('profile')) return route.fulfill({ json: { name: 'Sample Member', phone: '', address: '', version: 1 } });
    return route.fulfill({ json: teamResponse([owner, member]) });
  });
  await page.route('**/api/personnel-documents**', async (route) => {
    expect(new URL(route.request().url()).searchParams.get('member')).toBe(memberId);
    await route.fulfill({ json: { manager: true, member: memberId, documents: [] } });
  });
  await page.goto('/settings?tab=team');
  await page.getByRole('button', { name: 'Reload team' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'member@example.invalid' });
  await expect(row.getByRole('button')).toHaveCount(1);
  await row.getByRole('button', { name: 'Profile' }).click();
  const profile = page.getByRole('dialog', { name: 'Member profile' });
  await profile.getByRole('button', { name: 'Access', exact: true }).click();
  await profile.getByRole('button', { name: 'Edit access' }).click();
  await profile.getByLabel('Role title').fill('Coordinator');
  await profile.getByRole('button', { name: 'Save access' }).click();
  await expect(profile.getByRole('heading', { name: 'Coordinator' })).toBeVisible();
  await profile.getByRole('button', { name: 'Security', exact: true }).click();
  await expect(profile.getByRole('button', { name: 'Send password reset' })).toBeVisible();
  await profile.getByRole('button', { name: 'Documents', exact: true }).click();
  await expect(profile.getByRole('button', { name: 'Upload' })).toBeVisible();
  await expect(profile.getByLabel('Team member')).toHaveCount(0);
  await profile.getByLabel('File', { exact: true }).setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('draft') });
  await profile.getByRole('button', { name: 'Security', exact: true }).click();
  page.once('dialog', (dialog) => void dialog.dismiss());
  await profile.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(profile).toBeVisible();
  await profile.getByRole('button', { name: 'Documents', exact: true }).click();
  await expect(profile.getByLabel('File', { exact: true })).toHaveValue(/draft\.txt$/);
  page.once('dialog', (dialog) => void dialog.accept());
  await profile.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(profile).toHaveCount(0);
});

managerTest('member profile opens immediately and retries a failed contact lookup', async ({ page }, testInfo) => {
  const memberId = 'cf98e001-b31a-4fbc-9eba-31ac9215d440';
  const member = { ...owner, user_id: memberId, email: 'member@example.invalid', role: 'agent', team_name: 'Sample Member',
    role_title: 'Producer', direct_grants: { 'leads.view': 'assigned' }, setup_state: 'accepted', is_test_account: false };
  const other = { ...member, user_id: 'cf98e001-b31a-4fbc-9eba-31ac9215d441', email: 'other@example.invalid', team_name: 'Other Member' };
  let release!: () => void, releaseLate!: () => void, reads = 0;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const late = new Promise<void>((resolve) => { releaseLate = resolve; });
  await page.route('**/api/agency**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/agency') return route.fallback();
    if (url.searchParams.has('profile')) {
      reads++;
      if (reads === 1) {
        await pending;
        return route.fulfill({ status: 503, json: { message: 'Contact details unavailable.' } });
      }
      if (reads === 3) await late;
      if (url.searchParams.get('profile') === other.user_id) {
        return route.fulfill({ json: { name: 'Other Member', phone: '520-555-0202', address: '', version: 1 } });
      }
      return route.fulfill({ json: { name: 'Sample Member', phone: '520-555-0101', address: '', version: 1 } });
    }
    return route.fulfill({ json: teamResponse([owner, member, other]) });
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/settings?tab=team');
  await page.getByRole('button', { name: 'Reload team' }).click();
  await page.getByRole('listitem').filter({ hasText: member.email }).getByRole('button', { name: 'Profile' }).click();
  const profile = page.getByRole('dialog', { name: 'Member profile' });
  await expect(profile).toBeVisible();
  expect(await profile.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeDisabled();
  release();
  await expect(profile.getByRole('alert')).toContainText('Contact details unavailable.');
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeDisabled();
  await profile.getByRole('button', { name: 'Retry profile' }).click();
  await expect(profile.getByLabel('Phone')).toHaveValue('520-555-0101');
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeEnabled();
  await expect(profile.getByRole('button', { name: 'Save profile' })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('team-manager-member-profile-mobile-320.png') });
  await profile.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(profile.getByRole('region', { name: 'Member activity' })).toContainText('No matching events');
  expect(await profile.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('team-manager-member-activity-mobile-320.png') });
  await profile.getByRole('button', { name: 'Profile', exact: true }).click();
  await profile.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('listitem').filter({ hasText: member.email }).getByRole('button', { name: 'Profile' }).click();
  await expect.poll(() => reads).toBe(3);
  await profile.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('listitem').filter({ hasText: other.email }).getByRole('button', { name: 'Profile' }).click();
  await expect(profile.getByLabel('Phone')).toHaveValue('520-555-0202');
  const lateResponse = page.waitForResponse((response) => response.url().includes(`profile=${memberId}`));
  releaseLate();
  await lateResponse;
  await expect(profile.getByLabel('Phone')).toHaveValue('520-555-0202');
});

managerTest('Team manager ceilings block out-of-scope member edits and contact reads', async ({ page }, testInfo) => {
  const ceiling: TeamAccess = { 'team.manage': 'agency', 'leads.view': 'assigned' };
  const allowedMember: TeamMember = {
    user_id: 'cf98e001-b31a-4fbc-9eba-31ac9215d442',
    email: 'assigned-member@example.invalid',
    role: 'agent',
    active: true,
    team_name: 'Assigned Member',
    role_title: 'Producer',
    direct_grants: { 'leads.view': 'assigned' },
    setup_state: 'accepted',
    access_version: 1,
    invitation_id: null,
    is_test_account: false,
  };
  const outOfScopeMember: TeamMember = {
    ...allowedMember,
    user_id: 'cf98e001-b31a-4fbc-9eba-31ac9215d443',
    email: 'out-of-scope@example.invalid',
    team_name: 'Out of scope member',
    direct_grants: { 'policies.view': 'agency' },
  };
  const manager: TeamMember = {
    user_id: 'cf98e001-b31a-4fbc-9eba-31ac9215d444',
    email: 'manager@example.invalid',
    role: 'agent',
    active: true,
    team_name: 'Limited manager',
    role_title: 'Team Manager',
    direct_grants: ceiling,
    setup_state: 'accepted',
    access_version: 1,
    invitation_id: null,
    is_test_account: false,
  };
  const ownerMember: TeamMember = {
    user_id: owner.user_id,
    email: owner.email,
    role: 'owner',
    active: true,
    role_title: null,
    team_name: null,
    direct_grants: null,
    setup_state: null,
    access_version: 1,
    invitation_id: null,
    is_test_account: false,
  };
  const team: TeamSettingsData = {
    owner: false,
    managerGrants: ceiling,
    members: [ownerMember, manager, allowedMember, outOfScopeMember],
    presets: [],
    invitationIssue: null,
    activity: [],
  };
  const contactReads: string[] = [];
  const commands: unknown[] = [];
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route('**/api/agency**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/agency') return route.fallback();
    const memberId = url.searchParams.get('profile');
    if (memberId) {
      contactReads.push(memberId);
      if (memberId !== allowedMember.user_id) {
        return route.fulfill({ status: 403, json: { message: 'Contact details are outside manager authority.' } });
      }
      return route.fulfill({ json: { name: allowedMember.team_name, phone: '520-555-0142', address: '', version: 1 } });
    }
    if (route.request().method() !== 'GET') {
      commands.push(route.request().postDataJSON());
      return route.fulfill({ status: 405, json: { message: 'Unexpected Team mutation.' } });
    }
    return route.fulfill({ json: team });
  });

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/settings?tab=team');
  await page.getByRole('button', { name: 'Reload team', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const allowedRow = page.getByRole('listitem').filter({ hasText: allowedMember.email });
  await allowedRow.getByRole('button', { name: 'Profile', exact: true }).click();
  const profile = page.getByRole('dialog', { name: 'Member profile', exact: true });
  await expect(profile.getByLabel('Name', { exact: true })).toHaveValue('Assigned Member');
  await profile.getByRole('button', { name: 'Access', exact: true }).click();
  await profile.getByRole('button', { name: 'Edit access', exact: true }).click();
  await expect(profile.getByRole('checkbox', { name: 'View leads', exact: true })).toBeChecked();
  await expect(profile.getByRole('checkbox', { name: 'View policies and service work', exact: true })).toBeDisabled();
  await expect(profile.getByRole('combobox', { name: 'View leads scope', exact: true })).toHaveCount(0);
  expect(await profile.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await profile.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('team-manager-ceiling-permissions-mobile-320.png') });
  const saveAccess = profile.getByRole('button', { name: 'Save access', exact: true });
  await saveAccess.scrollIntoViewIfNeeded();
  await expect(saveAccess).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('team-manager-ceiling-save-mobile-320.png') });
  page.once('dialog', (dialog) => void dialog.accept());
  await profile.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(profile.getByRole('button', { name: 'Edit access', exact: true })).toBeVisible();
  await profile.getByRole('button', { name: 'Close', exact: true }).click();

  const excludedRow = page.getByRole('listitem').filter({ hasText: outOfScopeMember.email });
  await expect(excludedRow.getByRole('button', { name: 'Profile', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('team-manager-ceiling-roster-mobile-320.png') });
  await expect.poll(() => contactReads).toEqual([allowedMember.user_id]);
  expect(commands).toEqual([]);
  expect(pageErrors).toEqual([]);
});

managerTest('integration cards distinguish an unavailable status check from configuration details', async ({ page }) => {
  let allowRecovery = false;
  await page.route('**/api/settings/integrations?**', async (route) => {
    if (new URL(route.request().url()).searchParams.get('section') === 'other' && !allowRecovery) return route.fulfill({ status: 503, json: { message: 'Status check failed.' } });
    await route.fulfill({ json: { integrations: [
      { id: 'database', name: 'CRM database', state: 'healthy', detail: 'Connected.' },
      { id: 'gmail', name: 'Agent Gmail', state: 'missing', detail: 'Set CRM_MULTI_AGENT_ENABLED=true after setup.' },
      { id: 'openai', name: 'AI assistance', state: 'configured', detail: 'Configured.' },
      { id: 'resend', name: 'Email delivery', state: 'healthy', detail: 'Verified.' },
    ] } });
  });
  await page.goto('/settings?tab=integrations');
  await expect(page.getByRole('alert').filter({ hasText: 'Status check failed.' })).toBeVisible();
  await expect(page.getByText('Status unavailable').first()).toBeVisible();
  allowRecovery = true;
  await page.getByRole('button', { name: 'Retry status check' }).click();
  await expect(page.getByText('Agent Gmail is not enabled for CRM workflows.', { exact: false })).toBeVisible();
  const details = page.locator('details').filter({ hasText: 'Administrator setup' });
  await expect(details).not.toHaveAttribute('open');
  await expect(details.getByText('Set CRM_MULTI_AGENT_ENABLED=true after setup.')).toBeHidden();
  await details.locator('summary').click();
  await expect(details.getByText('Set CRM_MULTI_AGENT_ENABLED=true after setup.')).toBeVisible();
});

ownerTest('slow email status does not block the other integration cards', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let emailFails = false;
  let releaseEmail!: () => void;
  const pending = new Promise<void>((resolve) => { releaseEmail = resolve; });
  await page.route('**/api/settings/integrations?**', async (route) => {
    if (new URL(route.request().url()).searchParams.get('section') === 'email') {
      await pending;
      if (emailFails) return route.fulfill({ status: 503, json: { message: 'Email status unavailable.' } });
      return route.fulfill({ json: { integrations: [{ id: 'resend', name: 'Email delivery (Resend)', state: 'healthy', detail: 'Email verified.' }] } });
    }
    return route.fulfill({ json: { integrations: [
      { id: 'database', name: 'CRM database', state: 'healthy', detail: 'Database ready.' },
      { id: 'gmail', name: 'Agent Gmail', state: 'configured', detail: 'Gmail ready.' },
      { id: 'openai', name: 'AI assistance', state: 'configured', detail: 'AI configured.' },
    ] } });
  });
  await page.goto('/settings?tab=integrations');
  await expect(page.getByText('Database ready.')).toBeVisible();
  await expect(page.getByText('Gmail ready.')).toBeVisible();
  await expect(page.getByText('Email verified.')).toHaveCount(0);
  releaseEmail();
  await expect(page.getByText('Email verified.')).toBeVisible();
  emailFails = true;
  await page.getByRole('button', { name: 'Refresh status' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Email status unavailable.' })).toBeVisible();
  await expect(page.getByText('Last checked: Connected')).toBeVisible();
  await expect(page.getByText('Gmail ready.')).toBeVisible();
  emailFails = false;
  await page.getByRole('button', { name: 'Retry status check' }).click();
  await expect(page.getByText('Email verified.')).toBeVisible();
});

ownerTest('Team fits mobile and filters existing members without fetching the roster', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let reads = 0;
  await page.route('**/api/agency?team=true', async (route) => {
    reads++;
    await route.fulfill({ json: teamResponse([owner]) });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const shellLoaded = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/shell');
  await page.goto('/settings?tab=team');
  await shellLoaded;
  await page.getByRole('button', { name: 'Reload team', exact: true }).click();
  await expect(page.getByText('1–1 of 1')).toBeVisible();
  const readsAfterLoad = reads;
  const protectedAccess = page.getByText('Protected access', { exact: true });
  await expect(protectedAccess.first()).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Search team' });
  await search.fill('absent-browser-qa@example.invalid');
  await expect(search).toHaveValue('absent-browser-qa@example.invalid');
  await expect(page.getByText('No team members match these filters.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search team' }).clear();
  await expect(page.getByText('No team members match these filters.')).toHaveCount(0);
  await expect(protectedAccess.first()).toBeVisible();
  expect(reads).toBe(readsAfterLoad);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

ownerTest('real owner team endpoint reports whether invitations are available and lists blockers without changing access', async ({ context, settingsOwner }) => {
  void settingsOwner;
  const response = await context.request.get('/api/agency?team=true');
  expect(response.status(), await response.text()).toBe(200);
  const team: { owner: boolean; invitationIssue: string | null; members: unknown[] } = await response.json();
  expect(Array.isArray(team.members)).toBe(true);
  expect(team.owner).toBe(true);
  expect(team.invitationIssue === null || typeof team.invitationIssue === 'string').toBe(true);
});

ownerTest('automation drafts survive visiting another Settings tab without refetching or server navigation', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  const serverNavigations: string[] = [];
  await page.goto('/settings?tab=automation&section=sender');
  await expect(page.getByLabel('Agency name', { exact: true })).toBeVisible();
  const reads = data.requests.filter((request) => request === 'GET /api/settings/outreach').length;
  await page.getByLabel('Agency name', { exact: true }).fill('Unfinished sender draft');
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/settings' && request.headers().rsc === '1') serverNavigations.push(request.url());
  });
  await page.getByRole('tab', { name: 'Marketing permission', exact: true }).click();
  await page.getByRole('tab', { name: 'Automation & Outreach', exact: true }).click();
  await expect(page).toHaveURL(/section=sender/);
  await expect(page.getByLabel('Agency name', { exact: true })).toHaveValue('Unfinished sender draft');
  expect(data.requests.filter((request) => request === 'GET /api/settings/outreach')).toHaveLength(reads);
  expect(serverNavigations).toEqual([]);
});

ownerTest('discovery loads one tool at a time, retains edits and shows repairs rather than index dumps', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let researchReads = 0;
  let targetingReads = 0;
  let repaired = false;
  await page.route('**/api/intelligence/business-research-settings', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ action: 'retry_index', provider: 'irs', state: 'AZ' });
      repaired = true;
    } else researchReads++;
    await route.fulfill({ json: {
      settings: { enabled: false, tasks_enabled: false, task_capacity: 5, task_due_days: 3, refresh_days: 30, revision: 1 },
      sources: [], incomplete_jobs: [], partitions: [
        { provider: 'irs', state: 'AZ', status: repaired ? 'pending' : 'failed', cursor: 15, error: repaired ? null : 'Download failed. Retry this source.' },
        { provider: 'osm', state: 'AZ', status: 'complete', cursor: 90000, error: null },
      ],
    } });
  });
  await page.route('**/api/intelligence/operations', async (route) => {
    targetingReads++;
    await route.fulfill({ json: { settings: { config: DEFAULT_OPPORTUNITY_SETTINGS, revision: 1 } } });
  });
  await page.goto('/settings?tab=intelligence');
  await expect(page.getByRole('button', { name: 'Save research settings', exact: true })).toBeVisible();
  await expect(page.getByText('Directory indexes', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Source repairs' })).toContainText('IRS');
  await page.getByRole('button', { name: 'Retry source', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Source repairs' })).toHaveCount(0);
  const researchReadsAfterRetry = researchReads;
  await page.getByRole('button', { name: 'Targeting', exact: true }).click();
  await page.getByLabel('Industries', { exact: true }).fill('Restaurants');
  const readsBeforeSwitching = targetingReads;
  await page.getByRole('tab', { name: 'Marketing permission', exact: true }).click();
  await page.getByRole('tab', { name: 'Lead discovery', exact: true }).click();
  await expect(page.getByLabel('Industries', { exact: true })).toHaveValue('Restaurants');
  expect(researchReads).toBe(researchReadsAfterRetry);
  expect(targetingReads).toBe(readsBeforeSwitching);
  await expect(page.getByText('Source and processing availability', { exact: true })).toHaveCount(0);
});

ownerTest('integrations keep working controls and show actionable setup details inline', async ({ page, settingsOwner }) => {
  void settingsOwner;
  await page.route('**/api/settings/integrations?**', async (route) => route.fulfill({ json: { integrations: [
    { id: 'database', name: 'CRM database', state: 'healthy', detail: 'Connected and responding.' },
    { id: 'gmail', name: 'Agent Gmail', state: 'missing', detail: 'Configure GMAIL_PUBSUB_TOPIC in the deployment environment.' },
    { id: 'openai', name: 'AI assistance', state: 'missing', detail: 'Not configured.' },
    { id: 'resend', name: 'Email delivery', state: 'configured', detail: 'Verify the sending domain before sending.' },
  ] } }));
  await page.goto('/settings?tab=integrations');
  await expect(page.getByRole('button', { name: 'Help with Agent Gmail' })).toHaveCount(0);
  await expect(page.getByText(/Configure GMAIL_PUBSUB_TOPIC/)).toBeHidden();
  await page.getByText('Administrator setup', { exact: true }).click();
  await expect(page.getByText(/Configure GMAIL_PUBSUB_TOPIC/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Manage Gmail', exact: true })).toHaveAttribute('href', '/account?tab=integrations');
  await page.getByRole('link', { name: 'Manage email', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Email', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Send test & verify replies', exact: true })).toBeVisible();
});

ownerTest('marketing permission failures preserve the administrator draft', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let submissions = 0;
  await page.route('**/api/email/consent', async (route) => {
    submissions += 1;
    if (submissions === 1) return route.fulfill({ status: 503, json: { message: 'Permission could not be saved. Please try again.' } });
    expect(route.request().postDataJSON()).toEqual({
      email: 'opted-in@example.invalid', source: 'Recipient checked marketing opt-in on November 3.', granted: true,
    });

    return route.fulfill({ json: { message: 'Marketing permission recorded.' } });
  });
  const shellLoaded = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/shell');
  await page.goto('/settings?tab=permissions');
  await shellLoaded;
  const form = page.getByRole('button', { name: 'Save permission', exact: true });
  await expect(page.getByLabel('Permission', { exact: true })).toHaveValue('no');
  await page.getByLabel('Recipient email', { exact: true }).fill('opted-in@example.invalid');
  await page.getByLabel('Permission', { exact: true }).selectOption('yes');
  await page.getByLabel('How and when was permission given or withdrawn?').fill('Recipient checked marketing opt-in on November 3.');
  await form.click();
  await expect.poll(() => submissions).toBe(1);
  await expect(page.getByRole('alert').filter({ hasText: 'Permission could not be saved.' })).toHaveText('Permission could not be saved. Please try again.');
  await expect(page.getByLabel('Recipient email', { exact: true })).toHaveValue('opted-in@example.invalid');
  await form.click();
  await expect(page.getByText('Marketing permission recorded.')).toBeVisible();
  expect(submissions).toBe(2);
});

managerTest('settings and account tabs share the visual system and remain keyboard navigable', async ({ page }) => {
  await page.goto('/settings?tab=permissions');
  const settingsTab = page.getByRole('tab', { name: 'Marketing permission', exact: true });
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => settingsTab.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgb(8, 124, 161)');
  const settingsStyle = await settingsTab.evaluate((node) => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, color: style.color, radius: style.borderRadius };
  });
  expect(settingsStyle.background).not.toBe('rgba(0, 0, 0, 0)');
  await page.screenshot({ path: test.info().outputPath('settings-desktop.png'), fullPage: true });
  const clientErrors: string[] = [];
  page.on('pageerror', (error) => clientErrors.push(error.stack ?? error.message));
  await page.goto('/account?tab=profile');
  expect(clientErrors, clientErrors.join('\n')).toEqual([]);
  await expect(page.getByRole('heading', { name: 'My Account', exact: true })).toBeVisible();
  const accountTab = page.getByRole('tab', { name: 'Profile', exact: true });
  expect(await accountTab.evaluate((node) => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, color: style.color, radius: style.borderRadius };
  })).toEqual(settingsStyle);
  await accountTab.focus();
  await page.keyboard.press('ArrowRight');
  expect(clientErrors, clientErrors.join('\n')).toEqual([]);
  await expect(page.getByRole('tab', { name: 'Signature', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Signature', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('navigation', { name: 'Main navigation', exact: true })).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('account-mobile.png'), fullPage: true });
});
