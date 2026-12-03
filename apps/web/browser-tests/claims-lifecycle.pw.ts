import { test, ownerTest, expect } from './workspace-fixtures';

interface MockClaim {
  id: string;
  policy_id: string;
  client_id: string;
  account_id: string;
  claim_number: string;
  type: string;
  status: string;
  description: string;
  date_of_loss: string;
  version: number;
  created_at: string;
  policies: { insured_name: string; carrier: string };
  events: Array<{
    id: string;
    actor_id: string;
    event_type: string;
    from_status: string | null;
    to_status: string;
    snapshot: { description: string };
    created_at: string;
  }>;
}

ownerTest('mobile claims table indicates more actions and scrolls to them', async ({ page, data }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/policies**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/claims**', (route) => route.fulfill({ json: [{
    id: '93cc0991-93f5-45cb-9f48-008f5e8486a7', client_id: data.account.id,
    policy_id: '74d75b6d-53a3-4f20-9c40-8dd5f0ffb3bb', type: 'Auto', status: 'open',
    date_of_loss: '2026-11-05', policies: { insured_name: 'Synthetic insured', carrier: 'Fixture Carrier' }, events: [],
  }] }));
  await page.goto('/claims');
  await expect(page.getByText('Swipe horizontally to see more claim details and actions.')).toBeVisible();
  const action = page.getByRole('button', { name: 'Edit', exact: true });
  await action.focus();
  await expect(action).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByText('Swipe horizontally to see more claim details and actions.')).toBeHidden();
});

ownerTest('new claim form protects drafts and keeps HTTP and network errors actionable', async ({ page, data }) => {
  const policy = { id: '74d75b6d-53a3-4f20-9c40-8dd5f0ffb3bb', client_id: data.account.id, insured_name: 'Synthetic insured', carrier: 'Fixture Carrier' };
  let attempts = 0;
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/policies**', (route) => route.fulfill({ json: [policy] }));
  await page.route('**/api/claims**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [] });
    if (route.request().method() === 'POST') {
      attempts++;
      if (attempts === 1) return route.fulfill({ status: 503, json: { message: 'Claim creation unavailable.' } });
      if (attempts === 2) return route.abort('failed');
      await pending;
      return route.fulfill({ status: 201, json: {} });
    }
    return route.fallback();
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/claims');
  const trigger = page.getByRole('button', { name: '+ New Claim', exact: true });
  await expect(page.getByRole('region', { name: 'Claims table; scroll horizontally for details and actions' })).toBeVisible();
  await trigger.click();
  const editor = page.getByRole('dialog', { name: 'New Claim' });
  for (const name of ['Policy', 'Claim type', 'Date of loss', 'Description']) {
    const field = name === 'Description'
      ? editor.getByRole('textbox', { name, exact: true })
      : name === 'Date of loss'
        ? editor.getByLabel(name, { exact: true })
        : editor.getByRole('combobox', { name, exact: true });
    await expect(field).toBeVisible();
  }
  await editor.getByRole('combobox', { name: 'Policy' }).selectOption(policy.id);
  await editor.getByRole('combobox', { name: 'Claim type' }).selectOption('Auto');
  await editor.getByLabel('Date of loss').fill('2026-11-05');
  await editor.getByRole('textbox', { name: 'Description' }).fill('Synthetic incident');
  page.once('dialog', (warning) => { expect(warning.message()).toMatch(/unsaved changes/i); void warning.dismiss(); });
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('textbox', { name: 'Description' })).toHaveValue('Synthetic incident');
  await editor.getByRole('button', { name: 'Save Claim' }).click();
  await expect(editor.getByRole('alert')).toHaveText('Claim creation unavailable.');
  await expect(editor.getByRole('textbox', { name: 'Description' })).toHaveValue('Synthetic incident');
  await editor.getByRole('button', { name: 'Save Claim' }).click();
  await expect(editor.getByRole('alert')).toHaveText('Claim creation could not be confirmed. Retry this form.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  try {
    await editor.getByRole('button', { name: 'Save Claim' }).click();
    await expect(editor.getByLabel('Policy')).toBeDisabled();
    await expect(editor.getByRole('button', { name: 'Close new claim form' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(editor).toBeVisible();
    release();
    await expect(editor).toHaveCount(0);
    await expect(trigger).toBeFocused();
  } finally {
    release();
  }
});

ownerTest('mobile claim editor retains drafts and exposes save errors', async ({ page, data }, testInfo) => {
  const policy = { id: '74d75b6d-53a3-4f20-9c40-8dd5f0ffb3bb', client_id: data.account.id, insured_name: 'Synthetic insured', carrier: 'Fixture Carrier' };
  const claim = {
    id: '93cc0991-93f5-45cb-9f48-008f5e8486a7', policy_id: policy.id, client_id: data.account.id,
    type: 'Auto', status: 'open', description: 'Initial report', date_of_loss: '2026-11-05',
    version: 1, created_at: '2026-11-05T12:00:00Z', policies: policy, events: [],
  };
  let attempts = 0;
  let visible = true;
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/policies**', (route) => route.fulfill({ json: [policy] }));
  await page.route('**/api/claims**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: visible ? [claim] : [] });
    if (route.request().method() === 'PATCH') {
      attempts++;
      if (attempts === 1) return route.fulfill({ status: 503, json: { message: 'Claim update unavailable.' } });
      if (attempts === 2) return route.abort('failed');
      if (attempts === 4) visible = false;
      await pending;
      return route.fulfill({ json: {} });
    }
    return route.fallback();
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/claims');
  const trigger = page.getByRole('button', { name: 'Edit', exact: true });
  await trigger.click();
  const editor = page.getByRole('dialog', { name: 'Edit Claim' });
  for (const name of ['Policy', 'Claim type', 'Date of loss', 'Description', 'Status']) {
    const field = ['Policy', 'Claim type', 'Status'].includes(name)
      ? editor.getByRole('combobox', { name, exact: true })
      : name === 'Description'
        ? editor.getByRole('textbox', { name, exact: true })
        : editor.getByLabel(name, { exact: true });
    await expect(field).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath('claim-editor-mobile.png') });
  await editor.getByRole('textbox', { name: 'Description' }).fill('Unfinished claim');
  page.once('dialog', (warning) => { expect(warning.message()).toMatch(/unsaved changes/i); void warning.dismiss(); });
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('textbox', { name: 'Description' })).toHaveValue('Unfinished claim');
  await editor.getByRole('button', { name: 'Save Changes' }).click();
  await expect(editor.getByRole('alert')).toHaveText('Claim update unavailable.');
  await expect(editor.getByRole('alert')).toBeInViewport();
  await expect(editor.getByRole('textbox', { name: 'Description' })).toHaveValue('Unfinished claim');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await editor.getByRole('button', { name: 'Save Changes' }).click();
  await expect(editor.getByRole('alert')).toHaveText('Claim update could not be confirmed. Please try again.');
  await expect(editor.getByRole('textbox', { name: 'Description' })).toHaveValue('Unfinished claim');
  try {
    await editor.getByRole('button', { name: 'Save Changes' }).click();
    await expect(editor.getByRole('textbox', { name: 'Description' })).toBeDisabled();
    await expect(editor.getByRole('button', { name: 'Close claim editor' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(editor).toBeVisible();
    release();
    await expect(editor).toHaveCount(0);
    await expect(trigger).toBeFocused();
  } finally {
    release();
  }
  await trigger.click();
  await editor.getByRole('combobox', { name: 'Status', exact: true }).selectOption('closed');
  await editor.getByRole('button', { name: 'Save Changes' }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ New Claim', exact: true })).toBeFocused();
});

test('claims retain closed records and show status history', async ({ page, data }) => {
  const policy = {
    id: '74d75b6d-53a3-4f20-9c40-8dd5f0ffb3bb',
    client_id: data.account.id,
    insured_name: 'Lifecycle Fixture',
    carrier: 'Fixture Carrier',
  };
  const claim: MockClaim = {
    id: '93cc0991-93f5-45cb-9f48-008f5e8486a7',
    policy_id: policy.id,
    client_id: data.account.id,
    account_id: data.account.id,
    claim_number: 'FIXTURE-CLAIM-1',
    type: 'Auto',
    status: 'open',
    description: 'Initial loss report',
    date_of_loss: '2026-11-05',
    version: 1,
    created_at: '2026-11-05T12:00:00Z',
    policies: { insured_name: policy.insured_name, carrier: policy.carrier },
    events: [{
      id: 'claim-event-created',
      actor_id: 'fixture-agent',
      event_type: 'created',
      from_status: null,
      to_status: 'open',
      snapshot: { description: 'Initial loss report' },
      created_at: '2026-11-05T12:00:00Z',
    }],
  };
  let latestClaim: MockClaim = { ...claim };
  await page.route('**/api/policies**', async (route) => {
    await route.fulfill({ json: [policy] });
  });
  await page.route('**/api/claims**', async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      const filter = new URL(route.request().url()).searchParams.get('status') ?? 'open';
      await route.fulfill({
        json: filter === 'all' || latestClaim.status === filter ? [latestClaim] : [],
      });
      return;
    }
    if (method === 'PATCH') {
      const body = route.request().postDataJSON() as { version: number; status: string };
      expect(body.version).toBe(latestClaim.version);
      latestClaim = {
        ...latestClaim,
        status: body.status,
        version: latestClaim.version + 1,
        events: [...latestClaim.events, {
          id: `claim-event-${body.status}`,
          actor_id: 'fixture-agent',
          event_type: 'status_changed',
          from_status: latestClaim.status,
          to_status: body.status,
          snapshot: { description: latestClaim.description },
          created_at: '2026-11-05T13:00:00Z',
        }],
      };
      await route.fulfill({ json: latestClaim });
      return;
    }
    if (method === 'DELETE') {
      latestClaim = {
        ...latestClaim,
        status: 'closed',
        version: latestClaim.version + 1,
        events: [...latestClaim.events, {
          id: 'claim-event-closed',
          actor_id: 'fixture-agent',
          event_type: 'status_changed',
          from_status: latestClaim.status,
          to_status: 'closed',
          snapshot: { description: latestClaim.description },
          created_at: '2026-11-05T14:00:00Z',
        }],
      };
      await route.fulfill({ json: { ok: true, claim: latestClaim } });
      return;
    }
    await route.fulfill({ status: 405, json: { message: 'Method not supported.' } });
  });

  await page.goto('/claims');
  await page.getByLabel('Claim status filter').selectOption('all');
  await expect(page.getByText('Lifecycle Fixture')).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('combobox').last().selectOption('in_review');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(page.getByText('in_review', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'History (2)', exact: true }).click();
  await expect(page.getByText('open to in_review')).toBeVisible();

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('closed', { exact: true })).toBeVisible();
  await expect(page.getByText('in_review to closed')).toBeVisible();
});
