import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { Object.assign(window, { process: { env: {} } }); });
  await page.route('**/api/leads/intake?**', (route) => route.fulfill({ json: { matches: new URL(route.request().url()).searchParams.get('phone')?.replace(/\D/g, '') === '5205550199'
    ? [{ id: 'existing', type: 'lead', full_name: 'Existing Lead', match: ['phone'] }] : [] } }));
  await page.route('**/api/leads/intake/address', async (route) => {
    const body = route.request().postDataJSON() as { action: string };
    return route.fulfill({ json: body.action === 'suggest'
      ? { suggestions: [{ id: 'ChIJ1234567890', label: '123 Example St, Tucson, AZ 85701' }] }
      : { street: '123 Example St', city: 'Tucson', state: 'AZ', zip: '85701' } });
  });
  await page.goto('/browser-tests/lead-intake-harness.html');
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example St');
  await dialog.getByLabel('City *', { exact: true }).fill('Tucson');
  await dialog.getByLabel('ZIP *', { exact: true }).fill('85701');
});

test('formats phone, warns about duplicates, and fills the selected address', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  const phone = dialog.getByLabel('Phone *');
  await phone.fill('5205550199');
  await expect(phone).toHaveValue('(520) 555-0199');
  await expect(dialog.getByText('Possible existing record', { exact: false })).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example');
  await expect(dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' })).toBeHidden();
  await dialog.getByRole('combobox', { name: 'Home street address' }).press('ArrowDown');
  await dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' }).click();
  await expect(dialog.getByLabel('City *', { exact: true })).toHaveValue('Tucson');
  await expect(dialog.getByRole('combobox', { name: 'State *', exact: true })).toHaveValue('AZ');
  await expect(dialog.getByLabel('ZIP *', { exact: true })).toHaveValue('85701');
});

test('keeps quick intake, coverage details, script and actions usable', async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  await page.route('**/api/leads/intake', async (route) => {
    requests.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201, json: { id: 'new-lead' } });
  });

  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await expect(dialog.getByLabel('Date of birth', { exact: true })).toBeHidden();
  await expect(dialog.getByText('Drivers (0)')).toHaveCount(0);
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await expect(dialog.getByText('Drivers (1)')).toBeVisible();
  await expect(dialog.getByText('Vehicles (1)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Call script', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Live call script' })).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Save as Lead' });
  const before = await save.boundingBox();
  await dialog.getByLabel('Follow-up').selectOption('2');
  const after = await save.boundingBox();
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
  await save.click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toMatchObject({ follow_up_days: 2, intake: { vehicles: [], coverages: ['auto'] } });
});

test('allows the required call information to be saved without coverage details', async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  await page.route('**/api/leads/intake', async (route) => {
    requests.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 201, json: { id: 'new-lead' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toMatchObject({ intake: { coverages: [], vehicles: [], drivers: [], properties: [] } });
});

test('preserves searchable applicant details and shows property fields on selection', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Industry', exact: true }).fill('Healthcare practitioners');
  await dialog.getByRole('option', { name: 'Healthcare practitioners & technicians', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Occupation', exact: true }).fill('Registered Nurses');
  await dialog.getByRole('option', { name: 'Registered Nurses', exact: true }).click();
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await dialog.getByText('Additional applicant information (optional)', { exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Occupation', exact: true })).toHaveValue('Registered Nurses');
  await dialog.getByRole('button', { name: 'Homeowners', exact: true }).click();
  await expect(dialog.getByText('Properties (1)')).toBeVisible();
  await expect(dialog.getByLabel('Property 1 address')).toBeVisible();
});

test('requires a complete address but keeps quote information optional', async ({ page }) => {
  let saves = 0;
  await page.route('**/api/leads/intake', (route) => { saves++; return route.fulfill({ status: 201, json: { id: 'new-lead' } }); });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByLabel('ZIP *', { exact: true }).fill('');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  expect(saves).toBe(0);
  await expect(dialog.getByLabel('ZIP *', { exact: true })).toBeFocused();
  await dialog.getByLabel('ZIP *', { exact: true }).fill('85701');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => saves).toBe(1);
});

test('saves structured household, mileage, history and permission evidence', async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route('**/api/leads/intake', (route) => {
    submitted = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 201, json: { id: 'new-lead' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Manual vehicle entry' }).check();
  await dialog.getByLabel('Make', { exact: true }).fill('Honda');
  await dialog.getByText('Mileage, garaging & lienholder (optional)', { exact: true }).click();
  await dialog.getByLabel('Vehicle 1 Annual mileage', { exact: true }).fill('12000');
  await dialog.getByText('Household & co-applicants (optional)', { exact: true }).click();
  await dialog.getByRole('button', { name: '+ Add household member', exact: true }).click();
  await dialog.getByLabel('Household member 1 Full name', { exact: true }).fill('Other Caller');
  await dialog.getByText('Claims & driving history (optional)', { exact: true }).click();
  await dialog.getByLabel('Any claims in last 5 years (paid or unpaid)?', { exact: true }).selectOption('Yes');
  await dialog.getByRole('button', { name: '+ Add claim', exact: true }).click();
  await dialog.getByLabel('Claim 1 Loss / claim description', { exact: true }).fill('Wind damage');
  await dialog.getByText('Permission evidence (optional)', { exact: true }).click();
  await expect(dialog.getByLabel('SMS permission confirmed', { exact: true })).toHaveValue('');
  await dialog.getByLabel('SMS permission confirmed', { exact: true }).selectOption('Yes');
  await dialog.getByLabel('Authorization source / evidence reference', { exact: true }).fill('Signed form reference QA');
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect.poll(() => submitted).toBeDefined();
  expect(submitted).toMatchObject({ intake: { vehicles: [{ quote_details: { annual_mileage: '12000' } }],
    quote_details: { household: [{ name: 'Other Caller' }], claims: [{ description: 'Wind damage' }],
      permissions: { sms: 'Yes', evidence: 'Signed form reference QA' } } } });
});

test('retries only the document after a saved lead has an attachment failure', async ({ page }) => {
  let saves = 0, uploads = 0, confirmations = 0;
  await page.route('**/api/leads/intake', (route) => { saves++; return route.fulfill({ status: 201, json: { id: 'saved-lead' } }); });
  await page.route('**/private-upload', (route) => { uploads++; return route.fulfill({ status: 200, json: {} }); });
  await page.route('**/api/leads/saved-lead/documents', (route) => {
    const body = route.request().postDataJSON() as { action: string };
    if (body.action === 'start') return route.fulfill({ status: 201, json: {
      upload: { signed_url: 'http://127.0.0.1:4182/private-upload', storage_path: 'private-path', content_type: 'application/pdf' },
      file: { file_name: 'Declaration.pdf', content_type: 'application/pdf', file_size: 4 },
    } });
    confirmations++;
    return confirmations === 1 ? route.fulfill({ status: 500, json: { message: 'Temporary confirmation failure' } })
      : route.fulfill({ status: 201, json: { id: 'stored-document' } });
  });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByLabel('First name *').fill('Test');
  await dialog.getByLabel('Last name *').fill('Caller');
  await dialog.getByLabel('Phone *').fill('5205550198');
  await dialog.getByRole('button', { name: 'Attach dec page' }).click();
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'Declaration.pdf', mimeType: 'application/pdf', buffer: Buffer.from('test') });
  await dialog.getByRole('button', { name: 'Save as Lead' }).click();
  await expect(dialog.getByRole('alert')).toContainText('lead is saved');
  await expect(dialog.getByLabel('First name *')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Retry document upload', exact: true }).click();
  await expect.poll(() => confirmations).toBe(2);
  expect(saves).toBe(1); expect(uploads).toBe(1);
});

test('keeps the script and actions visible on a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await dialog.getByRole('button', { name: 'Call script', exact: true }).click();
  await dialog.getByRole('button', { name: 'Auto', exact: true }).click();
  await dialog.getByLabel('Follow-up').scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('heading', { name: 'Live call script' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save as Lead' })).toBeInViewport();
});
