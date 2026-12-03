import { expect, ownerTest, test } from './workspace-fixtures';
import { createClient } from '@supabase/supabase-js';

ownerTest('policy register keeps table headings during load and distinguishes failure from an empty list', async ({ page }) => {
  let releaseFirst: () => void = () => {};
  const firstRequest = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let requests = 0;
  await page.route('**/api/policies**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/policies' || url.searchParams.get('scope') !== 'register') {
      await route.fallback();
      return;
    }
    requests += 1;
    if (requests === 1) {
      await firstRequest;
      await route.fulfill({ status: 503, json: { message: 'Policies could not be loaded.' } });
      return;
    }
    await route.fulfill({ json: [] });
  });

  try {
    await page.goto('/policies');
    const table = page.getByRole('table');
    await expect(table).toHaveAttribute('aria-busy', 'true');
    await expect(table.getByRole('columnheader', { name: 'Insured', exact: true })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Status', exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading policies' })).toBeAttached();
  } finally {
    releaseFirst();
  }

  await expect(page.getByRole('alert').filter({ hasText: 'Policies could not be loaded.' })).toBeVisible();
  await expect(page.getByText('No policies found.', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry policies', exact: true }).click();
  await expect(page.getByText('No policies found.', { exact: true })).toBeVisible();
  expect(requests).toBe(2);
});

ownerTest('mobile policy editor labels fields, retains a failed draft and restores focus', async ({ page, data }, testInfo) => {
  const policy = {
    id: '74d75b6d-53a3-4f20-9c40-8dd5f0ffb3bb', client_id: data.account.id,
    insured_name: 'Synthetic insured', carrier: 'Fixture Carrier', line_of_business: 'Commercial',
    premium: 1200, policy_number: 'FIXTURE-1', effective_date: '2026-01-01', renewal_date: '2027-01-01', status: 'active',
  };
  let failures = 1;
  await page.route('**/api/policies**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [policy] });
    if (route.request().method() === 'PATCH') {
      if (failures-- > 0) return route.fulfill({ status: 503, json: { message: 'Policy update unavailable.' } });
      return route.fulfill({ json: {} });
    }
    return route.fallback();
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/policies');
  await expect(page.getByRole('region', { name: 'Policies table; scroll horizontally for details and actions' })).toBeVisible();
  await expect(page.getByText('Swipe horizontally to see policy details and actions.')).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Edit Synthetic insured policy FIXTURE-1', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Edit Policy', exact: true });
  for (const name of ['Insured name', 'Carrier', 'Line of business', 'Premium', 'Policy number', 'Effective date', 'Renewal date', 'Status']) {
    const field = name === 'Line of business'
      ? editor.getByRole('combobox', { name, exact: true })
      : editor.getByLabel(name, { exact: true });
    await expect(field).toBeVisible();
    expect(await field.evaluate((element) => element.closest('label')?.firstChild?.textContent?.trim())).toBe(name);
  }
  await page.screenshot({ path: testInfo.outputPath('policy-editor-mobile.png') });
  await editor.getByLabel('Carrier', { exact: true }).fill('Unfinished carrier');
  page.once('dialog', (warning) => { expect(warning.message()).toMatch(/unsaved changes/i); void warning.dismiss(); });
  await page.keyboard.press('Escape');
  await expect(editor.getByLabel('Carrier', { exact: true })).toHaveValue('Unfinished carrier');
  await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(editor.getByRole('alert')).toHaveText('Policy update unavailable.');
  await expect(editor.getByRole('alert')).toBeInViewport();
  await expect(editor.getByLabel('Carrier', { exact: true })).toHaveValue('Unfinished carrier');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

ownerTest('policy editor prevents losing edits while a save is pending', async ({ page, data }) => {
  const policy = {
    id: '74d75b6d-53a3-4f20-9c40-8dd5f0ffb3bb', client_id: data.account.id,
    insured_name: 'Synthetic insured', carrier: 'Fixture Carrier', line_of_business: 'Commercial',
    premium: 1200, policy_number: 'FIXTURE-1', effective_date: '2026-01-01', renewal_date: '2027-01-01', status: 'active',
  };
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/policies**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [policy] });
    if (route.request().method() === 'PATCH') {
      await pending;
      return route.fulfill({ json: {} });
    }
    return route.fallback();
  });
  try {
    await page.goto('/policies');
    await page.getByRole('button', { name: 'Edit Synthetic insured policy FIXTURE-1', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit Policy', exact: true });
    await editor.getByLabel('Carrier', { exact: true }).fill('Saved carrier');
    await editor.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await expect(editor.getByRole('button', { name: 'Saving Changes...', exact: true })).toBeDisabled();
    await expect(editor.getByLabel('Carrier', { exact: true })).toBeDisabled();
    await expect(editor.getByRole('combobox', { name: 'Line of business' })).toBeDisabled();
    await expect(editor.getByRole('button', { name: 'Close policy editor' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(editor).toBeVisible();
    release();
    await expect(editor).toHaveCount(0);
  } finally {
    release();
  }
});

test('restricted policy handoffs explain the limitation and return to scoped search', async ({ page, data }, testInfo) => {
  let prefillRequests = 0;
  await page.route('**/api/policies/prefill?*', async (route) => {
    prefillRequests++;
    await route.abort();
  });
  await page.route('**/api/staff-records?*', async (route) => {
    await route.fulfill({ json: { rows: [], more: false } });
  });
  const account = data.account.id;
  const record = 'f363c2c7-bac2-4c52-86d5-b99937f5a733';
  const handoffs = [
    `account_id=${account}`,
    `account_id=${account}&lead_id=${record}`,
    `account_id=${account}&quote_id=${record}`,
    `account_id=${account}&renew_from_id=${record}`,
    `account_id=${account}&rewrite_from_id=${record}`,
  ];

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const handoff of handoffs) {
      await page.goto(`/policies?${handoff}`);
      const notice = page.getByRole('alert').filter({ hasText: 'not available in your current workspace' });
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('Ask an authorized colleague');
      await expect(page.getByRole('link', { name: 'View policies' })).toBeVisible();
      if (handoff === handoffs[0]) {
        await page.screenshot({ path: testInfo.outputPath(`restricted-policy-${width}.png`), fullPage: true });
      }
    }
    await page.getByRole('link', { name: 'View policies' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/policies$/);
    await expect(page.getByLabel('Account name', { exact: true })).toBeVisible();
    await expect(page.getByText('No matching policies.')).toBeVisible();
  }
  expect(prefillRequests).toBe(0);
});

test('a member without policy access cannot open a policy handoff or prefill', async ({ context, data }) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)) {
    throw new Error('Permission verification requires the isolated local Supabase database.');
  }
  const identity = await context.request.get('/api/account');
  expect(identity.status()).toBe(200);
  const { email } = await identity.json() as { email: string };
  if (!email.startsWith('crm-browser-') || !email.endsWith('@example.invalid')) {
    throw new Error('Permission verification requires the disposable browser identity.');
  }
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const member = await admin.from('agency_members').select('user_id,email,role,direct_grants').eq('email', email).single();
  if (member.error || member.data.role !== 'agent') throw new Error('Disposable agent membership was not verified.');
  const user = await admin.auth.admin.getUserById(member.data.user_id);
  if (user.error || user.data.user?.user_metadata.crm_browser_qa !== true) throw new Error('Disposable browser identity was not verified.');
  try {
    const updated = await admin.from('agency_members').update({ direct_grants: { 'accounts.view': 'agency' } })
      .eq('user_id', member.data.user_id).eq('email', email).eq('role', 'agent');
    if (updated.error) throw new Error('Could not set disposable policy permissions.');
    const query = `account_id=${data.account.id}`;
    expect((await context.request.get(`/policies?${query}`)).status()).toBe(403);
    expect((await context.request.get(`/api/policies/prefill?${query}`)).status()).toBe(403);
  } finally {
    const restored = await admin.from('agency_members').update({ direct_grants: member.data.direct_grants })
      .eq('user_id', member.data.user_id).eq('email', email).eq('role', 'agent');
    if (restored.error) throw new Error('Could not restore disposable policy permissions.');
  }
});
