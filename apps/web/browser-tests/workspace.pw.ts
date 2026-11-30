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
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.goto('/clients');
  await page.locator(`main a[href="/clients/${data.account.id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/clients/${data.account.id}`));
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  expect(consoleErrors).not.toContain('useInsertionEffect must not schedule updates.');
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
  await page.goto(`/leads?lead=${leadId}`);
  const profile = page.getByRole('complementary', { name: 'Lead profile' });
  for (const viewport of [{ width: 489, height: 426 }, { width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await profile.getByRole('button', { name: 'Conversation', exact: true }).click();
    const draft = profile.getByRole('button', { name: 'Send', exact: true });
    await draft.scrollIntoViewIfNeeded();
    expect(await draft.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight
        && element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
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
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await dialog.getByLabel('VIN', { exact: true }).fill('1HGCM82633A004352');
  await dialog.getByLabel('VIN', { exact: true }).press('Enter');
  await expect(dialog.getByText('Vehicle decoded. Review the details before saving.', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Make', { exact: true })).toHaveValue('HONDA');
  await expect(dialog.getByLabel('First name *', { exact: true })).toHaveValue('Safe');
  expect(data.intakeBodies).toHaveLength(0);
  await expect(dialog.getByRole('searchbox')).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: 'Occupation', exact: true })).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Industry', exact: true }).selectOption('29');
  await dialog.getByRole('combobox', { name: 'Occupation', exact: true }).selectOption('29-1141.00');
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
  await dialog.getByRole('button', { name: 'Life', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Industry', exact: true }).selectOption('other');
  await dialog.getByRole('combobox', { name: 'Occupation', exact: true }).selectOption('other');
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