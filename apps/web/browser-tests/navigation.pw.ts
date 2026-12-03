import { ownerTest as test, expect, leadId } from './workspace-fixtures';
import { navigationCategories } from '../src/config/navigation';

test('Back returns to the originating CRM view and survives a reload', async ({ page }) => {
  await page.goto('/leads?view=queue');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page).toHaveURL(/\/clients$/);
  await page.reload();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/leads\?view=queue$/);
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
});

test('direct account links have a safe return path on mobile', async ({ page, data }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/clients/${data.account.id}`);
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/clients$/);
});

test('browser Back and reload cannot silently discard a new lead', async ({ page }) => {
  await page.goto('/clients');
  const sidebar = page.getByRole('navigation', { name: 'Main navigation' });
  await sidebar.getByRole('button', { name: 'Leads', exact: true }).click();
  await sidebar.getByRole('link', { name: 'Lead Pipeline', exact: true }).click();
  await page.getByRole('button', { name: '+ New Lead', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New Lead', exact: true });
  await form.getByLabel('First name *', { exact: true }).fill('Retain this draft');
  page.once('dialog', (dialog) => { expect(dialog.message()).toMatch(/unsaved changes/i); void dialog.dismiss(); });
  await page.goBack();
  await expect(page).toHaveURL(/\/leads$/);
  await expect(form.getByLabel('First name *', { exact: true })).toHaveValue('Retain this draft');
  const reloadDialog = page.waitForEvent('dialog');
  await page.evaluate(() => { window.setTimeout(() => window.location.reload(), 0); });
  const warning = await reloadDialog;
  expect(warning.type()).toBe('beforeunload');
  await warning.dismiss();
  await expect(form.getByLabel('First name *', { exact: true })).toHaveValue('Retain this draft');
  page.once('dialog', (dialog) => { expect(dialog.message()).toMatch(/unsaved changes/i); void dialog.accept(); });
  await page.goBack();
  await expect(page).toHaveURL(/\/clients$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/leads$/);
  await expect(form).toHaveCount(0);
});

test('sidebar warns before leaving edited account settings', async ({ page }) => {
  await page.route('**/api/account', (route) => route.fulfill({ json: {
    email: 'navigation-qa@example.invalid', full_name: 'Saved profile', contact_phone: '', role: 'owner',
  } }));
  await page.goto('/account');
  await page.getByLabel('Display name', { exact: true }).fill('Unfinished profile');
  const accounts = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Accounts', exact: true });
  page.once('dialog', (dialog) => { expect(dialog.message()).toMatch(/unsaved changes/i); void dialog.dismiss(); });
  await accounts.click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Unfinished profile');
  page.once('dialog', (dialog) => { expect(dialog.message()).toMatch(/unsaved changes/i); void dialog.dismiss(); });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
  page.once('dialog', (dialog) => { void dialog.accept(); });
  await accounts.click();
  await expect(page).toHaveURL(/\/clients$/);
});

test('closing intake asks before discarding, but an untouched form does not warn', async ({ page }) => {
  await page.goto('/leads');
  await page.getByRole('button', { name: '+ New Lead', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New Lead', exact: true });
  await form.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: '+ New Lead', exact: true }).click();
  await form.getByLabel('First name *', { exact: true }).fill('Unfinished');
  page.once('dialog', (dialog) => { void dialog.dismiss(); });
  await form.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(form).toBeVisible();
  page.once('dialog', (dialog) => { void dialog.accept(); });
  await form.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page).toHaveURL(/\/clients$/);
});

test('course breadcrumbs omit nonexistent intermediate routes', async ({ page }) => {
  await page.route('**/api/learning/courses/list', (route) => route.fulfill({ json: { courses: [] } }));
  await page.route('**/api/learning/progress/get', (route) => route.fulfill({ json: { progress: [] } }));
  await page.goto('/learning/course/contractor-insurance-fundamentals/overview');
  const breadcrumbs = page.getByRole('navigation', { name: 'Breadcrumb', exact: true });
  await expect(breadcrumbs.getByRole('link', { name: 'Training', exact: true })).toHaveAttribute('href', '/learning');
  await expect(breadcrumbs.locator('a[href="/learning/course"]')).toHaveCount(0);
  await expect(breadcrumbs.locator('a[href="/learning/course/contractor-insurance-fundamentals"]')).toHaveCount(0);
});

test('policy shortcut stays in the app and returns to its exact lead view with a discard warning', async ({ page, data }) => {
  data.linked = true;
  data.lead.account_id = data.account.id;
  await page.route('**/api/policies/prefill?**', (route) => route.fulfill({ json: {
    account_id: data.account.id, account_name: data.account.full_name, lead_id: leadId,
    insured_name: data.lead.full_name, phone: data.lead.phone, email: data.lead.email,
    address: data.lead.address, line_of_business: data.lead.line_of_business,
  } }));
  await page.route('**/api/policies/insured-assets?**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/policies/identity?**', (route) => route.fulfill({ json: [data.lead] }));
  await page.goto(`/leads?view=queue&lead=${leadId}`);
  await page.evaluate(() => { document.documentElement.dataset.navigationQa = 'same-document'; });
  await page.getByRole('button', { name: 'Record policy', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New Policy', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dataset.navigationQa)).toBe('same-document');
  await page.getByPlaceholder('Carrier', { exact: true }).fill('Unfinished carrier');
  page.once('dialog', (dialog) => { expect(dialog.message()).toMatch(/unsaved changes/i); void dialog.dismiss(); });
  await page.evaluate(() => window.history.back());
  await expect(page.getByPlaceholder('Carrier', { exact: true })).toHaveValue('Unfinished carrier');
  page.once('dialog', (dialog) => { void dialog.accept(); });
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(new RegExp(`/leads\\?view=queue&lead=${leadId}$`));
  await expect(page.getByRole('complementary', { name: 'Lead profile' })).toBeVisible();
});

test('refreshing Gmail status preserves unsaved sender edits and their leave warning', async ({ page, data }) => {
  await page.route('**/api/agency', (route) => route.fulfill({ json: {
    member: { user_id: 'navigation-qa', email: 'navigation-qa@example.invalid', role: 'owner', active: true,
      sender_profile: data.outreachSettings.sender_profile, gmail_ai_opt_in: false },
    members: [], gmail_ai_enabled: false,
  } }));
  await page.route('**/api/gmail', (route) => route.fulfill({ json: { connection: null, review: [] } }));
  await page.goto('/account?tab=signature');
  const sender = page.getByRole('textbox', { name: 'My display name', exact: true });
  await sender.fill('Unfinished sender');
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(sender).toHaveValue('Unfinished sender');
  page.once('dialog', (dialog) => { expect(dialog.message()).toMatch(/unsaved changes/i); void dialog.dismiss(); });
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page).toHaveURL(/\/account\?tab=signature$/);
  await expect(sender).toHaveValue('Unfinished sender');
});

test('account editing keeps its draft when closing or navigating is cancelled', async ({ page }) => {
  await page.goto('/clients');
  await expect(page.getByRole('button', { name: 'Remove Leo Example', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Test Account 01', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Leo Example', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit account', exact: true });
  for (const name of ['Account name', 'Phone', 'Email', 'Address', 'Source']) {
    const field = editor.getByRole('textbox', { name, exact: true });
    await expect(field).toBeVisible();
    await expect(field.locator('..')).toHaveText(name);
  }
  await expect(editor.getByRole('combobox', { name: 'Preferred contact', exact: true })).toBeVisible();
  await editor.getByRole('textbox', { name: 'Account name', exact: true }).fill('Unfinished account edit');
  page.once('dialog', (warning) => { expect(warning.message()).toMatch(/unsaved changes/i); void warning.dismiss(); });
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(editor.getByRole('textbox', { name: 'Account name', exact: true })).toHaveValue('Unfinished account edit');
  page.once('dialog', (warning) => { void warning.accept(); });
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
});

test('mobile account row actions are reachable by keyboard across the scrolling table', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/clients');
  const region = page.getByRole('region', { name: 'Accounts table; scroll horizontally for more details and actions' });
  await expect(region).toBeVisible();
  await region.focus();
  await expect(region).toBeFocused();
  const table = page.getByRole('table');
  const account = table.getByRole('link', { name: 'Leo Example', exact: true });
  const edit = table.getByRole('button', { name: 'Edit Leo Example', exact: true });
  await account.focus();
  await expect(account).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(edit).toBeFocused();
  await expect(edit).toBeInViewport();
  expect(await table.locator('..').evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
});

test('account editor shows field labels and remains usable on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/clients');
  await page.getByRole('button', { name: 'Edit Leo Example', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit account', exact: true });
  for (const name of ['Account name', 'Phone', 'Email', 'Address', 'Source']) {
    const field = editor.getByRole('textbox', { name, exact: true });
    await expect(field.locator('..')).toHaveText(name);
    await expect(field).toBeVisible();
  }
  await editor.getByRole('textbox', { name: 'Email', exact: true }).fill('phone@example.invalid');
  await editor.getByRole('button', { name: 'Save Changes', exact: true }).scrollIntoViewIfNeeded();
  await expect(editor.getByRole('button', { name: 'Save Changes', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
});

test('lead editing labels fields and preserves a draft through dismissal and save failure', async ({ page, data }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let fail = true;
  await page.route('**/api/leads', (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    return route.fulfill(fail
      ? { status: 503, json: { message: 'Lead update unavailable.' } }
      : { json: data.lead });
  });
  await page.goto('/leads?view=list');
  const row = page.getByRole('row').filter({ hasText: 'Leo Example' });
  await expect(row.getByRole('link', { name: 'Client for Leo Example', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Archive Leo Example', exact: true })).toBeVisible();
  const trigger = row.getByRole('button', { name: 'Edit Leo Example', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Edit Lead', exact: true });
  await expect(editor).toBeVisible();
  for (const name of ['Name', 'Phone', 'Email', 'Line of business', 'Source', 'Estimated premium ($)']) {
    await expect(editor.getByLabel(name, { exact: true })).toBeVisible();
  }
  await expect(editor.getByRole('combobox', { name: 'Status', exact: true })).toBeVisible();
  await editor.getByLabel('Name', { exact: true }).fill('Unfinished lead');
  page.once('dialog', (warning) => { expect(warning.message()).toMatch(/unsaved changes/i); void warning.dismiss(); });
  await page.keyboard.press('Escape');
  await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('Unfinished lead');
  await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(editor.getByRole('alert')).toHaveText('Lead update unavailable.');
  await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('Unfinished lead');
  fail = false;
  await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('Dashboard closes the mobile navigation and leaves content usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/clients');
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation', exact: true })).not.toBeVisible();
});

test('a lead in list view can be opened with the keyboard on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/leads?view=list');
  const lead = page.getByRole('button', { name: 'Leo Example', exact: true });
  await expect(lead).toBeVisible();
  await lead.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Lead profile' })).toBeVisible();
});

test('mobile lead row actions are reachable by keyboard across the scrolling table', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/leads?view=list');
  const region = page.getByRole('region', { name: 'Leads table; scroll horizontally for more details and actions' });
  await expect(region).toBeVisible();
  await region.focus();
  await expect(region).toBeFocused();
  const table = page.getByRole('table');
  const lead = table.getByRole('button', { name: 'Leo Example', exact: true });
  const client = table.getByRole('link', { name: 'Client for Leo Example', exact: true });
  const scroller = table.locator('..');
  await lead.focus();
  await expect(lead).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(client).toBeFocused();
  await expect(client).toBeInViewport();
  expect(await scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
});

test('all sidebar destinations resolve without authentication redirects or broken pages', async ({ context }) => {
  test.setTimeout(120_000);
  const destinations = ['/', ...navigationCategories.flatMap((category) => category.sections
    ? category.sections.flatMap((section) => section.items.map((item) => item.href)) : category.href ? [category.href] : [])];
  for (const href of destinations) {
    const response = await context.request.get(href);
    expect(response.status(), href).toBe(200);
    expect(new URL(response.url()).pathname, href).not.toBe('/login');
  }
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'narrow-mobile', width: 320, height: 640 },
] as const) {
  test(`core workspaces load with accessible headings and fit ${viewport.name}`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.route('**/api/communication/inbox?**', (route) => route.fulfill({ json: { conversations: [], total: 0 } }));
    await page.route('**/api/learning/courses/list', (route) => route.fulfill({ json: { courses: [] } }));
    await page.route('**/api/learning/progress/get', (route) => route.fulfill({ json: { progress: [] } }));
    await page.route('**/api/claims?**', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/certificates', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/endorsements?**', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/import', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/reports?**', (route) => route.fulfill({ json: {
      metrics: { mtd_written_premium: 120, ytd_written_premium: 120, active_clients: 1, active_policies: 1, open_claims: 0, open_endorsements: 0 },
      premiumTrend: [{ month: 'Nov 2026', premium: 120 }], carrierMix: [], carrierOptions: [],
      claimsStatus: [], leadPipeline: [], reportCards: [], drilldowns: { policies: [], claims: [], endorsements: [], leads: [] },
    } }));
    const routes = [
      { path: '/', name: 'dashboard', heading: 'Dashboard', loaded: 'Total Written Premium' },
      { path: '/tasks', name: 'tasks', heading: 'Tasks', loaded: 'Leo Example: respond to website request' },
      { path: '/clients', name: 'accounts', heading: 'Accounts', loaded: 'Leo Example' },
      { path: '/policies', name: 'policies', heading: 'Policies', loaded: 'No policies found.' },
      { path: '/leads?view=list', name: 'leads', heading: 'Leads', loaded: 'Leo Example' },
      { path: '/communication', name: 'communication', heading: 'Communication Center', loaded: 'No conversations yet. Send a message from any lead or account and the thread will appear here.' },
      { path: '/scheduler?view=list', name: 'calendar', heading: 'Calendar & Events', loaded: 'Calendar & appointments' },
      { path: '/learning', name: 'learning', heading: 'Learning Center', loaded: 'Contractor Liability and Risk Master Course' },
      { path: '/claims', name: 'claims', heading: 'Claims', loaded: 'No claims found for this filter.' },
      { path: '/certificates', name: 'certificates', heading: 'Certificates', loaded: 'No certificates found.' },
      { path: '/renewals', name: 'renewals', heading: 'Renewals', loaded: 'No renewals found for this window.' },
      { path: '/outreach', name: 'outreach', heading: 'Outreach', loaded: 'Nothing waiting. Enroll a lead from its profile drawer (Overview tab) or run the engine to draft due steps.' },
      { path: '/endorsements', name: 'endorsements', heading: 'Endorsements', loaded: 'No open endorsements found.' },
      { path: '/leads/import', name: 'import', heading: 'Import Center', loaded: 'No imports yet.' },
      { path: '/reports', name: 'reports', heading: 'Reports', loaded: 'MTD Premium' },
    ];
    for (const route of routes) {
      await page.goto(route.path);
      await expect(page.getByRole('main').getByRole('heading', { name: route.heading, level: 1, exact: true })).toBeAttached();
      await expect(page.getByText(route.loaded, { exact: true }).filter({ visible: true }).first()).toBeVisible();
      if (route.name === 'dashboard') {
        await expect(page.getByRole('img', { name: /Task timing:/ })).toBeAttached({ timeout: 30_000 });
        await expect(page.getByText('No renewals due in the next 30 days.', { exact: true })).toBeVisible();
      }
      if (route.name === 'calendar') await expect(page.getByRole('status', { name: 'Loading calendar' })).toHaveCount(0);
      if (route.name === 'learning') await expect(page.getByRole('status', { name: 'Loading courses and progress' })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), route.path).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`${route.name}-${viewport.name}.png`) });
    }
  });
}
