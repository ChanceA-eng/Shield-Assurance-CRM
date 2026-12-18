import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/leads/intake?**', (route) => route.fulfill({ json: { matches: new URL(route.request().url()).searchParams.get('phone')?.replace(/\D/g, '') === '5205550199'
    ? [{ id: 'existing', type: 'lead', full_name: 'Existing Lead', match: ['phone'] }] : [] } }));
  await page.route('**/api/leads/intake/address', async (route) => {
    const body = route.request().postDataJSON() as { action: string };
    return route.fulfill({ json: body.action === 'suggest'
      ? { suggestions: [{ id: 'ChIJ1234567890', label: '123 Example St, Tucson, AZ 85701' }] }
      : { street: '123 Example St', city: 'Tucson', state: 'AZ', zip: '85701' } });
  });
  await page.goto('/browser-tests/lead-intake-harness.html');
});

test('formats phone, warns about duplicates, and fills the selected address', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  const phone = dialog.getByLabel('Phone *');
  await phone.fill('5205550199');
  await expect(phone).toHaveValue('(520) 555-0199');
  await expect(dialog.getByText('Possible existing record', { exact: false })).toBeVisible();
  await dialog.getByText('Address (optional)').click();
  await dialog.getByRole('combobox', { name: 'Home street address' }).fill('123 Example');
  await expect(dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' })).toBeHidden();
  await dialog.getByRole('combobox', { name: 'Home street address' }).press('ArrowDown');
  await dialog.getByRole('option', { name: '123 Example St, Tucson, AZ 85701' }).click();
  await expect(dialog.getByLabel('City', { exact: true })).toHaveValue('Tucson');
  await expect(dialog.getByRole('combobox', { name: 'State', exact: true })).toHaveValue('AZ');
  await expect(dialog.getByLabel('ZIP', { exact: true })).toHaveValue('85701');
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
  await expect(dialog.getByText('Properties (0)')).toBeVisible();
  await dialog.getByRole('button', { name: '+ Add property' }).click();
  await expect(dialog.getByLabel('Property 1 address')).toBeVisible();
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
