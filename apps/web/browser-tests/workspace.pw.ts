import { test, ownerTest, expect, leadId } from './workspace-fixtures';

test('accounts remain identifiable while loading and show errors before retry', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let requests = 0;
  await page.route('**/api/staff-records?*', async (route) => {
    requests++;
    if (requests === 1) {
      await pending;
      return route.fulfill({ status: 503, json: { message: 'Accounts are unavailable.' } });
    }
    return route.fulfill({ json: { rows: [], more: false } });
  });
  await page.goto('/clients');
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
  await expect(page.getByText('Loading accounts...')).toBeVisible();
  await expect(page.getByText('No matching accounts.')).toHaveCount(0);
  release();
  await expect(page.getByRole('alert').filter({ hasText: 'Accounts are unavailable.' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No matching accounts.')).toBeVisible();
});

test('claims retain their filter while loading and recover from a failed request', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let requests = 0;
  await page.route(/\/api\/claims\?/, async (route) => {
    requests++;
    if (requests === 1) {
      await pending;
      return route.abort('failed');
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/claims');
  await expect(page.getByLabel('Claim status filter')).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Insured' })).toBeVisible();
  await expect(page.getByRole('table')).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByText('No claims found for this filter.')).toHaveCount(0);
  release();
  await expect(page.getByRole('alert').filter({ hasText: 'Claims could not be loaded.' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('table')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByText('No claims found for this filter.')).toBeVisible();
});

ownerTest('client-side account navigation does not schedule state updates during router insertion effects', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/clients');
  await page.locator(`main a[href="/clients/${data.account.id}"]`).click();
  await expect(page, `Navigation console errors: ${consoleErrors.join('\n')}; page errors: ${pageErrors.join('\n')}`)
    .toHaveURL(new RegExp(`/clients/${data.account.id}`), { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  expect(consoleErrors).not.toContain('useInsertionEffect must not schedule updates.');
  expect(pageErrors).toEqual([]);
});

ownerTest('populated account actions and section tabs remain usable at desktop and 320px on revisit', async ({ page, data, settingsOwner }, testInfo) => {
  void settingsOwner;
  const pageErrors: string[] = [];
  const actions = ['Record policy', 'Intake requests', 'Add note', 'Add reminder', 'Add asset', 'Communication'];
  const main = page.locator('#crm-main');
  const fixtureTimestamp = '2026-12-01T10:00:00.000Z';
  data.policies.push({
    id: 'a12294f6-7130-40e6-a419-0d33dd767001',
    client_id: data.account.id,
    insured_name: data.account.full_name,
    carrier: 'Harbor Test Mutual',
    line_of_business: 'Commercial Auto',
    premium: 2450,
    policy_number: 'POL-ACCT-2027',
    effective_date: '2026-01-01',
    renewal_date: '2027-01-01',
    expiration_date: '2027-01-01',
    status: 'active',
    billing_type: 'direct',
    created_at: fixtureTimestamp,
  });
  data.notes.push({
    id: 'a12294f6-7130-40e6-a419-0d33dd767002',
    lead_id: null,
    client_id: data.account.id,
    content: 'Pinned service note for mobile review.',
    note_type: 'service',
    pinned: true,
    author_name: 'Verification agent',
    updated_by: null,
    created_at: fixtureTimestamp,
    updated_at: fixtureTimestamp,
  });
  data.tasks.push({
    id: 'a12294f6-7130-40e6-a419-0d33dd767003',
    subject: 'Leo Example: Confirm renewal terms',
    description: 'Review the carrier renewal terms.',
    due_date: '2026-12-12T18:00:00.000Z',
    status: 'open',
    priority: 'high',
    kind: 'task',
    related_type: 'client',
    related_id: data.account.id,
    related_name: data.account.full_name,
    account_id: data.account.id,
    note_id: null,
    completed_at: null,
    created_at: fixtureTimestamp,
    updated_at: fixtureTimestamp,
  });
  data.assets.push({
    id: 'a12294f6-7130-40e6-a419-0d33dd767004',
    client_id: data.account.id,
    lead_id: null,
    title: 'Existing fleet vehicle',
    asset_type: 'vehicle',
    value: null,
    metadata: {
      details: { year: '2024', make: 'Ford', model: 'Transit', vin: 'QA-ACCOUNT-VEHICLE' },
      source: 'agent_verified',
      source_reference: 'Synthetic account fixture',
    },
    archived_at: null,
    created_at: fixtureTimestamp,
    updated_at: fixtureTimestamp,
    created_by: 'Verification agent',
    updated_by: null,
  });
  let questionnaireWrites = 0;
  await page.route('**/api/policy-change-requests?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/questionnaires?*', async (route) => {
    if (route.request().method() !== 'GET') {
      questionnaireWrites++;
      return route.fulfill({ status: 405, json: { message: 'Unexpected questionnaire write.' } });
    }
    const action = new URL(route.request().url()).searchParams.get('action');
    return route.fulfill({ json: action === 'context' ? { name: data.account.full_name, email: data.account.email } : [] });
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  for (const viewport of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 320, height: 844 }] as const) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto(`/clients/${data.account.id}`);
    await expect(page.getByRole('heading', { name: data.account.full_name, exact: true })).toBeVisible();
    await expect(main.getByText('Harbor Test Mutual · Commercial Auto', { exact: true })).toBeVisible();
    await expect(main.getByText('POL-ACCT-2027', { exact: false })).toBeVisible();
    await expect(main.getByText('Pinned service note for mobile review.', { exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: /Confirm renewal terms/ })).toBeVisible();
    for (const name of actions) {
      await expect(main.getByRole('button', { name, exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name, exact: true })).toBeEnabled();
    }
    await expect(main.locator('[data-tab]')).toHaveCount(7);
    const overview = main.getByRole('button', { name: 'Overview', exact: true });
    await expect(overview).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`account-detail-${viewport.name}.png`), fullPage: true });

    if (viewport.width === 320) {
      const noteContent = 'Mobile account detail regression note';
      await main.getByRole('button', { name: 'Add note', exact: true }).click();
      const noteInput = main.getByRole('textbox', { name: 'Note', exact: true });
      await expect(noteInput).toBeVisible();
      await noteInput.fill(noteContent);
      const saveNote = main.getByRole('button', { name: 'Save note', exact: true });
      await expect(saveNote).toBeEnabled();
      await saveNote.scrollIntoViewIfNeeded();
      await saveNote.click();
      await expect(main.getByRole('status')).toContainText('Note saved to this account history.');
      expect(data.notes.some((note) => note.client_id === data.account.id && note.content === noteContent)).toBe(true);

      const intake = main.getByRole('button', { name: 'Intake requests', exact: true });
      await intake.click();
      const intakeDialog = page.getByRole('dialog', { name: 'Intake requests', exact: true });
      await expect(intakeDialog).toBeVisible();
      const intakeBounds = await intakeDialog.boundingBox();
      if (!intakeBounds) throw new Error('Intake dialog did not have visible bounds.');
      expect(intakeBounds.x).toBeGreaterThanOrEqual(0);
      expect(intakeBounds.x + intakeBounds.width).toBeLessThanOrEqual(viewport.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await intakeDialog.getByRole('button', { name: 'Close intake requests', exact: true }).click();
      await expect(intakeDialog).toBeHidden();
      await expect(intake).toBeFocused();

      const assetName = 'Mobile account asset';
      await main.getByRole('button', { name: 'Add asset', exact: true }).click();
      await main.getByRole('textbox', { name: 'Name / label', exact: true }).fill(assetName);
      const saveAsset = main.getByRole('button', { name: 'Save asset', exact: true });
      await expect(saveAsset).toBeEnabled();
      await saveAsset.scrollIntoViewIfNeeded();
      await saveAsset.click();
      await expect(main.getByRole('heading', { name: assetName, exact: true })).toBeVisible();
      expect(data.assets.some((asset) => asset.client_id === data.account.id && asset.title === assetName)).toBe(true);
    }

    const policies = main.getByRole('button', { name: 'Policies', exact: true });
    await policies.focus();
    await page.keyboard.press('Enter');
    await expect(policies).toHaveAttribute('aria-pressed', 'true');
    const policyDetails = main.locator('article').filter({ hasText: 'POL-ACCT-2027' });
    await expect(policyDetails).toHaveCount(1);
    await expect(policyDetails).toContainText('Harbor Test Mutual');
    if (viewport.width === 320) {
      await page.screenshot({ path: testInfo.outputPath('account-detail-populated-policies-mobile.png'), fullPage: true });
    }
    await page.reload();
    await expect(page.getByRole('heading', { name: data.account.full_name, exact: true })).toBeVisible();
    await expect(overview).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }

  expect(questionnaireWrites).toBe(0);
  expect(pageErrors).toEqual([]);
});

ownerTest('mobile Account detail exposes a failed load and recovers on explicit retry', async ({ page, data, settingsOwner }, testInfo) => {
  void settingsOwner;
  await page.setViewportSize({ width: 320, height: 844 });
  let coreRequests = 0;
  await page.route(`**/api/clients/${data.account.id}/workspace?*`, async (route) => {
    if (new URL(route.request().url()).searchParams.get('mode') !== 'core') return route.fallback();
    coreRequests++;
    if (coreRequests === 1) {
      return route.fulfill({ status: 503, json: { message: 'Temporary account workspace failure.' } });
    }
    return route.fallback();
  });

  await page.goto(`/clients/${data.account.id}`);
  const alert = page.getByRole('alert').filter({ hasText: 'Temporary account workspace failure.' });
  await expect(alert).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Account unavailable', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('account-detail-retry-error.png'), fullPage: true });

  await alert.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('heading', { name: data.account.full_name, exact: true })).toBeVisible();
  expect(coreRequests).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('account-detail-retry-recovered.png'), fullPage: true });
});

ownerTest('lead editing opens a popup, retains failed edits and saves without duplicate header controls', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  const updates: Array<Record<string, unknown>> = [];
  let saved: Record<string, unknown> | null = null;
  await page.route(/\/api\/leads(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== 'PATCH') {
      if (saved && route.request().method() === 'GET') return route.fulfill({ json: [saved] });
      return route.fallback();
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    updates.push(body);
    if (updates.length === 1) return route.fulfill({ status: 503, json: { message: 'Changes were not saved. Try again.' } });
    saved = { ...data.lead, ...body };
    return route.fulfill({ json: saved });
  });
  await page.route(`**/api/leads/${leadId}`, (route) => route.fulfill({ json: { ...(saved ?? data.lead), intake_event_ids: [] } }));
  await page.goto(`/leads?lead=${leadId}`);
  const profile = page.getByRole('complementary', { name: 'Lead profile' });
  const header = profile.locator('[data-lead-profile-header]');
  await expect(header.locator('input')).toHaveCount(0);
  await expect(header.getByRole('button', { name: /^Add / })).toHaveCount(0);
  const edit = header.getByRole('button', { name: 'Edit', exact: true });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit lead', exact: true });
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue(data.lead.full_name);
  await dialog.getByLabel('Name', { exact: true }).fill('Discard this change');
  page.once('dialog', (confirmation) => { expect(confirmation.message()).toMatch(/unsaved changes/i); void confirmation.accept(); });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(edit).toBeFocused();
  expect(updates).toHaveLength(0);
  await edit.click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue(data.lead.full_name);
  await dialog.getByLabel('Name', { exact: true }).fill('Reviewed lead');
  await dialog.getByLabel('Phone', { exact: true }).fill('+15205550123');
  await dialog.getByLabel('Email', { exact: true }).fill('reviewed@example.invalid');
  await dialog.getByLabel('Address', { exact: true }).fill('456 Updated Street');
  await dialog.getByLabel('Estimated premium ($)', { exact: true }).fill('1234.56');
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Changes were not saved. Try again.');
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Reviewed lead');
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(profile.getByRole('heading', { name: 'Reviewed lead', exact: true })).toBeVisible();
  expect(updates[1]).toEqual(updates[0]);
  expect(updates[1]).toMatchObject({ id: leadId, full_name: 'Reviewed lead', estimated_premium: '1234.56',
    phone: '+15205550123', email: 'reviewed@example.invalid', address: '456 Updated Street' });
  await page.reload();
  await expect(profile.getByRole('heading', { name: 'Reviewed lead', exact: true })).toBeVisible();
  await profile.getByRole('button', { name: 'Conversation', exact: true }).click();
  await edit.click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Reviewed lead');
  await expect(dialog.getByLabel('Estimated premium ($)', { exact: true })).toHaveValue('1234.56');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(edit).toBeFocused();
});

ownerTest('lead profile remains scrollable and composer controls are not covered by Rashi', async ({ page, settingsOwner }) => {
  void settingsOwner;
  test.setTimeout(120_000);
  await page.goto(`/leads?lead=${leadId}`, { waitUntil: 'domcontentloaded' });
  await page.addStyleTag({ content: 'nextjs-portal { display: none; }' });
  const profile = page.getByRole('complementary', { name: 'Lead profile' });
  for (const viewport of [{ width: 489, height: 426 }, { width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await profile.getByRole('button', { name: 'Conversation', exact: true }).click();
    const draft = profile.getByRole('button', { name: 'Send', exact: true });
    await draft.scrollIntoViewIfNeeded();
    const hit = await draft.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const blocker = target instanceof HTMLElement ? target.closest('button') : null;
      return {
        clickable: rect.top >= 0 && rect.bottom <= window.innerHeight && (target === element || element.contains(target)),
        target: target instanceof HTMLElement ? { tag: target.tagName, text: target.innerText, className: target.className } : null,
        blocker: blocker ? { text: blocker.innerText, className: blocker.className } : null,
        button: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      };
    });
    expect(hit.clickable, `${viewport.width}x${viewport.height} Send hit target: ${JSON.stringify(hit)}`).toBe(true);
    expect(await profile.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await profile.getByRole('button', { name: 'Overview', exact: true }).click();
    await profile.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    expect(await profile.evaluate((element) =>
      Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop) < 2)).toBe(true);
  }
});

ownerTest('banners retain every unworked arrival in newest-first order and acknowledge only the opened request', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  data.addArrivals(26);
  await page.goto('/');
  const queue = page.getByRole('region', { name: 'Unreviewed website requests' });
  await expect(queue.getByRole('link', { name: 'Open profile', exact: true })).toHaveCount(26);
  await expect(queue.locator('p a')).toHaveText(data.arrivals.map((arrival) => arrival.full_name));
  await expect(page.getByRole('link', { name: '12 due today', exact: true })).toHaveCount(0);
  await queue.getByRole('button', { name: 'Dismiss request from Leo Example', exact: true }).click();
  await expect(queue.getByRole('link', { name: 'Open profile', exact: true })).toHaveCount(25);
  await page.reload();
  await expect(queue.getByRole('link', { name: 'Open profile', exact: true })).toHaveCount(25);
  data.addArrivals(26);
  await page.goto(`/leads?lead=${leadId}`);
  await expect(page.getByRole('button', { name: 'Edit', exact: true }).first()).toBeVisible();
  await expect(queue.getByRole('link', { name: 'Open profile', exact: true })).toHaveCount(25);
  expect(data.arrivals.every((arrival) => arrival.id !== leadId)).toBe(true);
});

ownerTest('a brief queue refresh failure stays out of the banner and recovers when connected', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let attempts = 0;
  await page.route('**/api/leads/attention', async (route) => {
    attempts += 1;
    if (attempts === 1) return route.abort('failed');
    return route.fulfill({ json: { leads: [], total: 0 } });
  });
  await page.goto('/');
  await expect.poll(() => attempts).toBe(1);
  await expect(page.getByRole('region', { name: 'Unreviewed website requests' })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => attempts).toBe(2);
  await expect(page.getByRole('region', { name: 'Unreviewed website requests' })).toHaveCount(0);
});

ownerTest('persistent queue failures show one useful retry while keeping loaded requests', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  data.addArrivals(1);
  await page.goto('/');
  const queue = page.getByRole('region', { name: 'Unreviewed website requests' });
  await expect(queue.getByRole('link', { name: 'Open profile', exact: true })).toHaveCount(1);
  await page.route('**/api/leads/attention', (route) => route.abort('failed'));
  for (let attempt = 0; attempt < 2; attempt++) {
    await Promise.all([
      page.waitForEvent('console', { predicate: (message) => message.type() === 'error' && message.text().includes('[website-requests/refresh]') }),
      page.evaluate(() => window.dispatchEvent(new Event('online'))),
    ]);
  }
  await expect(queue.getByRole('alert')).toHaveText('New requests could not refresh.Retry');
  await expect(queue.getByRole('link', { name: 'Open profile', exact: true })).toHaveCount(1);
  await expect(queue).not.toContainText(/Failed to fetch|last loaded queue|migration/);
  await page.unroute('**/api/leads/attention');
  await queue.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(queue.getByRole('alert')).toHaveCount(0);
});

ownerTest('notes and dated named reminders survive a failed response, complete and reopen across profile and global Tasks', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.goto(`/leads?lead=${leadId}`);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Client reported three trucks. Request all VINs before quoting.');
  await page.getByLabel('Also create a reminder', { exact: true }).check();
  await page.getByLabel('Action to take', { exact: true }).fill('Request all VINs');
  await page.getByLabel('Date and time - America/Phoenix', { exact: true }).fill('2026-11-02T09:30');
  data.failNoteAfterCommit = true;
  await page.getByRole('button', { name: 'Save note & reminder', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Temporary response failure' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('Client reported three trucks. Request all VINs before quoting.');
  await page.getByRole('button', { name: 'Save note & reminder', exact: true }).click();
  await expect(page.getByText('Note and reminder saved together.', { exact: true })).toBeVisible();
  expect(data.notes).toHaveLength(1);
  expect(data.noteSaveIds[0]).toBe(data.noteSaveIds[1]);
  const reminder = data.tasks.find((task) => task.note_id === data.notes[0].id);
  expect(reminder?.subject).toBe('Leo Example: Request all VINs');
  expect(reminder?.due_date).toBe('2026-11-02T16:30:00.000Z');
  await page.getByRole('button', { name: /^Tasks \(/ }).click();
  await page.getByRole('button', { name: 'Complete Leo Example: Request all VINs', exact: true }).click();
  await page.getByRole('button', { name: /^Completed \(/ }).click();
  await expect(page.getByRole('button', { name: 'Reopen Leo Example: Request all VINs', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reopen Leo Example: Request all VINs', exact: true }).click();
  await page.goto('/tasks');
  await expect(page.getByRole('button', { name: 'Open Leo Example', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Complete Leo Example: Request all VINs', exact: true }).click();
  await page.getByRole('button', { name: /^Completed \(/ }).click();
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Open Leo Example', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reopen Leo Example: Request all VINs', exact: true }).click();
  expect(data.tasks.find((task) => task.id === reminder?.id)?.status).toBe('open');
  expect(data.requests.some((request) => request.includes('/api/ai/') || request.endsWith('/draft-outreach'))).toBe(false);
});

ownerTest('multiple assets retain per-type drafts and archive/restore without changing coverage', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.goto(`/leads?lead=${leadId}`);
  await page.getByRole('button', { name: 'Assets', exact: true }).click();
  await page.getByRole('button', { name: 'Add asset', exact: true }).first().click();
  await page.getByLabel('Name / label', { exact: true }).fill('Truck 1');
  await page.getByRole('checkbox', { name: 'Manual vehicle entry' }).check();
  await page.getByLabel('Make', { exact: true }).fill('Ford');
  await page.getByRole('combobox', { name: 'Year', exact: true }).selectOption('2022');
  await page.getByRole('combobox', { name: 'Asset type', exact: true }).selectOption('property');
  await page.getByLabel('Property address', { exact: true }).fill('123 Test Street');
  await page.getByRole('combobox', { name: 'Asset type', exact: true }).selectOption('vehicle');
  await expect(page.getByLabel('Make', { exact: true })).toHaveValue('Ford');
  await page.getByRole('combobox', { name: 'Asset type', exact: true }).selectOption('property');
  await expect(page.getByLabel('Property address', { exact: true })).toHaveValue('123 Test Street');
  await page.getByRole('combobox', { name: 'Asset type', exact: true }).selectOption('vehicle');
  await page.getByRole('button', { name: 'Save asset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Truck 1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add asset', exact: true }).first().click();
  await page.getByLabel('Name / label', { exact: true }).fill('Truck 2');
  await page.getByRole('button', { name: 'Save asset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Truck 2', exact: true })).toBeVisible();
  expect(data.assets).toHaveLength(2);
  await page.getByRole('button', { name: 'Archive', exact: true }).first().click();
  await page.getByRole('button', { name: 'Archived', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await page.getByRole('button', { name: 'Current', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Truck 1', exact: true })).toBeVisible();
  expect(data.assets.every((asset) => !asset.archived_at)).toBe(true);
  await expect(page.getByRole('region', { name: 'Assets & drivers' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('complementary', { name: 'Lead profile' })).toBeVisible();
  await page.getByRole('button', { name: 'Assets', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Truck 2', exact: true })).toBeVisible();
});

ownerTest('explicit account linking preserves saved-work IDs and client refreshes do not discard another tab draft', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.goto(`/leads?lead=${leadId}`);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Call notes to carry forward to the account.');
  await page.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(page.getByText('Note saved to this account history.', { exact: true })).toBeVisible();
  const noteId = data.notes[0].id;
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'Link / create account', exact: true }).click();
  await page.getByRole('button', { name: 'Create separate prospect account', exact: true }).click();
  await page.getByRole('link', { name: 'Open account: Leo Example', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/clients/${data.account.id}`), { timeout: 15000 });
  await expect(page.getByText('Prospect', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
  await expect(page.getByText('Call notes to carry forward to the account.', { exact: true })).toBeVisible();
  expect(data.notes[0].id).toBe(noteId);
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('A separate call, not an edit of the old note.');
  await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
  await page.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(page.getByText('A separate call, not an edit of the old note.', { exact: true })).toBeVisible();
  expect(data.notes).toHaveLength(2);
  expect(data.notes.find((note) => note.id === noteId)?.content).toBe('Call notes to carry forward to the account.');
  await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Unsaved call draft must survive another tab save.');
  await page.getByRole('button', { name: 'Add asset', exact: true }).first().click();
  await page.getByLabel('Name / label', { exact: true }).fill('Account property');
  await page.getByRole('combobox', { name: 'Asset type', exact: true }).selectOption('property');
  await page.getByLabel('Property address', { exact: true }).fill('456 Test Street');
  await page.getByRole('button', { name: 'Save asset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Account property', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Notes/ }).click();
  await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('Unsaved call draft must survive another tab save.');
  data.policies = [{ id: 'policy', client_id: data.account.id, status: 'active', effective_date: '2020-01-01', expiration_date: '2099-01-01', carrier: 'Test carrier' }];
  await page.reload();
  await expect(page.getByText('Active client', { exact: true })).toBeVisible();
});

ownerTest('dedicated account directory supports search, filters, pagination and a focused mobile profile', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.goto('/');
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '30 matching accounts' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(25);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(5);
  await page.getByRole('searchbox', { name: 'Search accounts', exact: true }).fill('Leo');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Active clients', exact: true }).click();
  await expect(page.getByText('No accounts found.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Prospects', exact: true }).click();
  await page.getByRole('link', { name: 'Leo Example', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Next actions', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pinned notes', exact: true })).toBeVisible();
  await expect(page.getByText('Underwriting Risk Analysis', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Communication', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Client conversation', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Assets & People', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Assets & drivers' })).toBeVisible();
  expect(data.requests.some((request) => request.includes('/api/ai/'))).toBe(false);
});

ownerTest('new lead intake warns about existing records, prefills drivers, and opens the created lead', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.goto('/leads');
  await page.getByRole('button', { name: '+ New Lead', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *', { exact: true }).fill('Maria');
  await dialog.getByLabel('Last name *', { exact: true }).fill('Lopez');
  await dialog.getByLabel('Phone *', { exact: true }).fill('(602) 555-0142');
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example St');
  await dialog.getByLabel('City *', { exact: true }).fill('Tucson');
  await dialog.getByLabel('ZIP *', { exact: true }).fill('85701');
  await dialog.getByLabel('Email', { exact: true }).fill(data.lead.email);
  await expect(dialog.getByText('Possible existing record', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute('href', `/leads?lead=${leadId}`);
  await dialog.getByLabel('Email', { exact: true }).fill('maria@example.invalid');
  await dialog.getByRole('combobox', { name: 'Lead source *', exact: true }).selectOption('referral');
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await expect(dialog.getByLabel('Driver 1 name', { exact: true })).toHaveValue('Maria Lopez');
  await dialog.getByRole('checkbox', { name: 'Manual vehicle entry' }).check();
  await dialog.getByLabel('Make', { exact: true }).fill('Toyota');
  await dialog.getByRole('button', { name: 'Save as Lead', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Edit', exact: true }).first()).toBeVisible();
  const intake = data.intakeBodies[0]?.intake as Record<string, unknown> | undefined;
  expect(intake).toMatchObject({ kind: 'personal', source: 'referral', coverages: ['auto'] });
  expect(intake?.drivers).toEqual([expect.objectContaining({ name: 'Maria Lopez', relationship: 'Self' })]);
  expect(intake?.vehicles).toEqual([expect.objectContaining({ make: 'Toyota' })]);
});

ownerTest('VIN Enter only decodes, unfinished intake survives, and explicit lead save retains optional details', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.route('**/api/vehicles?vin=*', (route) => route.fulfill({ json: { details: { vin: '1HGCM82633A004352', year: '2003', make: 'HONDA', model: 'Accord' } } }));
  await page.goto('/leads');
  await page.getByRole('button', { name: '+ New Lead', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *', { exact: true }).fill('Safe');
  await dialog.getByLabel('Last name *', { exact: true }).fill('Intake');
  await dialog.getByLabel('Phone *', { exact: true }).fill('5205550199');
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example St');
  await dialog.getByLabel('City *', { exact: true }).fill('Tucson');
  await dialog.getByLabel('ZIP *', { exact: true }).fill('85701');
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await dialog.getByLabel('VIN', { exact: true }).fill('1HGCM82633A004352');
  await dialog.getByLabel('VIN', { exact: true }).press('Enter');
  await expect(dialog.getByText('Vehicle decoded. Review the details before saving.', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Make', { exact: true })).toHaveValue('HONDA');
  await expect(dialog.getByLabel('First name *', { exact: true })).toHaveValue('Safe');
  expect(data.intakeBodies).toHaveLength(0);
  await expect(dialog.getByRole('searchbox')).toHaveCount(0);
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Occupation', exact: true })).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Industry', exact: true }).fill('Healthcare practitioners');
  await dialog.getByRole('option', { name: 'Healthcare practitioners & technicians', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Occupation', exact: true }).fill('Registered Nurses');
  await dialog.getByRole('option', { name: 'Registered Nurses', exact: true }).click();
  await dialog.getByLabel('Employer', { exact: true }).press('Enter');
  expect(data.intakeBodies).toHaveLength(0);
  const driver = dialog.getByRole('group', { name: 'Driver 1', exact: true });
  await driver.getByLabel('Driver 1 address', { exact: true }).fill('456 Current Street');
  await driver.getByLabel('Driver 1 years at current address', { exact: true }).fill('1');
  await driver.getByRole('button', { name: 'Add previous address', exact: true }).click();
  const previous = driver.getByRole('group', { name: 'Driver 1 previous address 1', exact: true });
  await previous.getByLabel('Address', { exact: true }).fill('123 Previous Street');
  await previous.getByLabel('Years at address', { exact: true }).fill('2');
  const address = await driver.getByLabel('Driver 1 address', { exact: true }).boundingBox();
  const tenure = await driver.getByLabel('Driver 1 years at current address', { exact: true }).boundingBox();
  expect(tenure!.y).toBeGreaterThan(address!.y);
  await expect(dialog.getByRole('group', { name: 'Optional applicant information' }).getByLabel(/years at current address/i)).toHaveCount(0);
  await expect(dialog.getByText(/O\*NET|USDOL|CC BY/)).toHaveCount(0);
  await dialog.getByLabel('Driver 1 license number', { exact: true }).fill('QA-DL-12345');
  await dialog.getByLabel('Driver 1 license issue date', { exact: true }).fill('2020-01-01');
  await dialog.getByLabel('Driver 1 license expiration date', { exact: true }).fill('2030-01-01');
  await dialog.getByLabel('Requested coverage effective date', { exact: true }).fill('2027-01-01');
  await dialog.getByRole('button', { name: 'Save as Lead', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  expect(data.intakeBodies).toHaveLength(1);
  expect(data.intakeBodies[0]).toMatchObject({ destination: 'lead', intake: {
    additional_details: { occupation: 'Registered Nurses', occupation_code: '29-1141.00', occupation_industry: '29', requested_effective: '2027-01-01' },
    drivers: [expect.objectContaining({ license_number: 'QA-DL-12345', license_expires: '2030-01-01', address: '456 Current Street',
      years_at_address: '1', previous_addresses: [expect.objectContaining({ address: '123 Previous Street', years_at_address: '2' })] })],
    vehicles: [expect.objectContaining({ make: 'HONDA', model: 'Accord' })],
  } });
});

ownerTest('explicit account destination retains manual occupation and opens the account without a lead save', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.route('**/api/leads/intake', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    data.intakeBodies.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201, json: { id: data.account.id, destination: 'account' } });
  });
  await page.goto('/leads');
  await page.getByRole('button', { name: '+ New Lead', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *', { exact: true }).fill('Account');
  await dialog.getByLabel('Last name *', { exact: true }).fill('Intake');
  await dialog.getByLabel('Phone *', { exact: true }).fill('5205550198');
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example St');
  await dialog.getByLabel('City *', { exact: true }).fill('Tucson');
  await dialog.getByLabel('ZIP *', { exact: true }).fill('85701');
  await dialog.getByRole('button', { name: 'Life', exact: true }).click();
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Industry', exact: true }).fill('Other');
  await dialog.getByRole('option', { name: 'Other', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Occupation', exact: true }).fill('Other');
  await dialog.getByRole('option', { name: 'Other - enter manually', exact: true }).click();
  await dialog.getByLabel('Other occupation', { exact: true }).fill('Specialist profession');
  await dialog.getByRole('button', { name: 'Save as Account', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/clients/${data.account.id}`));
  expect(data.intakeBodies).toHaveLength(1);
  expect(data.intakeBodies[0]).toMatchObject({ destination: 'account', intake: { additional_details: { occupation: 'Specialist profession', occupation_code: '' } } });
});

ownerTest('unread client messages raise a red badge and tasks snooze to a picked Arizona date and time', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  data.unreadMessages = { total: 2, byClient: { [data.account.id]: 2 }, byLead: { [leadId]: 2 } };
  await page.goto('/tasks');
  await expect(page.getByLabel('2 unread messages', { exact: true }).first()).toBeVisible();
  const seeded = data.tasks[0];
  await page.getByRole('combobox', { name: `Snooze ${seeded.subject}`, exact: true }).selectOption('custom');
  const picker = page.getByLabel('Snooze until (agency time)', { exact: true });
  await expect(picker).toBeVisible();
  const year = new Date().getUTCFullYear() + 1;
  await picker.fill(`${year}-12-01T14:15`);
  await page.getByRole('button', { name: 'Save snooze', exact: true }).click();
  await expect(picker).toHaveCount(0);
  expect(data.tasks.find((task) => task.id === seeded.id)?.due_date).toBe(`${year}-12-01T21:15:00.000Z`);
  await page.getByRole('combobox', { name: `Snooze ${seeded.subject}`, exact: true }).selectOption('nextweek');
  await expect.poll(() => new Date(data.tasks.find((task) => task.id === seeded.id)?.due_date ?? 0).getUTCHours()).toBe(16);
});

test('policy profile shows confirmed term dates and links only to its same-account prior term', async ({ page, data }) => {
  const currentId = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
  const priorId = 'c3db2f75-a682-4d14-8c76-693b4f123456';
  const prior = { id: priorId, policy_number: 'POLICY-OLD', effective_date: '2024-01-01', expiration_date: '2025-01-01', status: 'expired' };
  const current = { id: currentId, client_id: data.account.id, insured_name: data.account.full_name, carrier: 'Verified Carrier',
    line_of_business: 'Commercial', sub_type: 'Auto', premium: 2450.75, policy_number: 'POLICY-CURRENT',
    effective_date: '2025-01-01', renewal_date: '2026-01-01', expiration_date: '2026-01-01',
    status: 'expired', billing_type: 'direct', source: 'confirmed issuance', prior_policy_id: priorId,
    quote_snapshot: { carrier: 'Quoted Carrier', premium: 2300, line_of_business: 'Commercial Auto', notes: 'Historical quote only' },
    related_prior_term: prior };
  data.policies.push(current);
  await page.route('**/api/clients/*/context?*', async (route) => {
    const url = new URL(route.request().url());
    await route.fulfill({ json: { type: 'policy', record: url.searchParams.get('id') === priorId ? prior : current } });
  });
  await page.goto(`/clients/${data.account.id}?context_type=policy&context_id=${currentId}`);
  const term = page.getByRole('region', { name: 'Policy term details' });
  await expect(term.getByText('POLICY-CURRENT')).toBeVisible();
  await expect(term.getByText('$2,450.75')).toBeVisible();
  await expect(term.getByText('2025-01-01', { exact: true })).toBeVisible();
  await expect(term.getByText('2026-01-01', { exact: true })).toHaveCount(2);
  await term.getByRole('link', { name: /POLICY-OLD/ }).click();
  await expect(page.getByRole('region', { name: 'Policy term details' }).getByText('POLICY-OLD')).toBeVisible();
});