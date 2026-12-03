import { ownerTest as test, expect } from './workspace-fixtures';

test('mobile endorsements table exposes horizontally clipped actions', async ({ page, data }) => {
  const policy = {
    id: '60cd1210-4019-4c36-b3cf-cb506ded71ae',
    client_id: data.account.id,
    insured_name: 'Synthetic insured',
    carrier: 'Fixture Carrier',
  };
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let editAttempts = 0;
  let visible = true;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/policies**', (route) => route.fulfill({ json: [policy] }));
  const endorsement = {
    id: 'c659dc78-59a0-4fc7-a904-33d4238dc0dd',
    policy_id: policy.id,
    client_id: data.account.id,
    type: 'Address update',
    effective_date: '2026-12-01',
    status: 'open',
    created_at: '2026-11-05T12:00:00Z',
    policies: { insured_name: policy.insured_name, carrier: policy.carrier },
  };
  await page.route('**/api/endorsements**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: visible ? [endorsement] : [] });
    editAttempts++;
    if (editAttempts === 1) return route.abort('failed');
    await pending;
    visible = false;
    return route.fulfill({ json: endorsement });
  });
  await page.goto('/endorsements');
  await expect(page.getByText('Swipe horizontally to see endorsement details and actions.')).toBeVisible();
  const region = page.getByRole('region', { name: 'Endorsements table; scroll horizontally for details and actions' });
  await region.focus();
  await expect(region).toBeFocused();
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.focus();
  await expect(edit).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit Endorsement' });
  await dialog.getByLabel('Description').fill('Draft');
  const save = dialog.getByRole('button', { name: 'Save Changes' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('could not be confirmed');
  await expect(dialog.getByLabel('Description')).toHaveValue('Draft');
  try {
    await save.click();
    await expect(dialog.getByLabel('Description')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    release();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: '+ New Endorsement' })).toBeFocused();
  } finally {
    release();
  }
});

test('narrow endorsement form exposes labeled controls in a dialog', async ({ page, data }) => {
  const policy = {
    id: '60cd1210-4019-4c36-b3cf-cb506ded71ae',
    client_id: data.account.id,
    insured_name: 'Synthetic insured',
    carrier: 'Fixture Carrier',
  };
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/policies**', (route) => route.fulfill({ json: [policy] }));
  await page.route('**/api/endorsements**', (route) => route.fulfill({ json: [] }));
  await page.goto('/endorsements');
  const trigger = page.getByRole('button', { name: '+ New Endorsement', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New Endorsement' });
  for (const label of ['Policy', 'Endorsement type']) {
    await expect(dialog.getByRole('combobox', { name: label, exact: true })).toBeVisible();
  }
  for (const label of ['Effective date', 'Description']) {
    await expect(dialog.getByLabel(label)).toBeVisible();
  }
  await expect(dialog).toBeInViewport();
  await dialog.getByLabel('Description').fill('Unsaved endorsement draft.');
  page.once('dialog', (warning) => { expect(warning.message()).toMatch(/unsaved changes/i); void warning.dismiss(); });
  await page.keyboard.press('Escape');
  await expect(dialog.getByLabel('Description')).toHaveValue('Unsaved endorsement draft.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  page.once('dialog', (warning) => { void warning.accept(); });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('endorsement request preserves its draft and recovers from save failures', async ({ page, data }) => {
  const policy = { id: '60cd1210-4019-4c36-b3cf-cb506ded71ae', client_id: data.account.id, insured_name: 'Synthetic insured', carrier: 'Fixture Carrier' };
  let attempts = 0;
  await page.route('**/api/policies**', (route) => route.fulfill({ json: [policy] }));
  await page.route('**/api/endorsements**', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    attempts++;
    return attempts === 1 ? route.fulfill({ status: 503, json: { message: 'Endorsement unavailable.' } }) : route.abort('failed');
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/endorsements');
  const trigger = page.getByRole('button', { name: '+ New Endorsement' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New Endorsement' });
  await dialog.getByRole('combobox', { name: 'Policy', exact: true }).selectOption(policy.id);
  await dialog.getByRole('combobox', { name: 'Endorsement type', exact: true }).selectOption('Address Change');
  await dialog.getByLabel('Effective date').fill('2026-11-05');
  await dialog.getByLabel('Description').fill('Draft');
  const save = dialog.getByRole('button', { name: 'Save Endorsement' });
  await save.click();
  await expect(dialog.getByRole('alert')).toHaveText('Endorsement unavailable.');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('could not be confirmed');
  await expect(save).toBeEnabled();
  await expect(dialog.getByLabel('Description')).toHaveValue('Draft');
  page.once('dialog', (warning) => void warning.accept());
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(trigger).toBeFocused();
});
