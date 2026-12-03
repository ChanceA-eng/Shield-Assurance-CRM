import { test, ownerTest, expect } from './workspace-fixtures';

interface MockRenewalReview {
  id: string;
  policy_id: string;
  account_id: string;
  renewal_term: string;
  status: string;
  assigned_to: string;
  assigned_email: string;
  notes: string;
  follow_up_date: string | null;
  next_policy_id: string | null;
  version: number;
  events: Array<{
    id: string;
    actor_id: string;
    event_type: string;
    from_status: string | null;
    to_status: string;
    snapshot: Record<string, unknown>;
    created_at: string;
  }>;
}

ownerTest('mobile renewals table indicates more actions and scrolls to them', async ({ page, data }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/renewals**', (route) => route.fulfill({ json: {
    window: '30', counts: { '30': 1, '60': 0, '90': 0, overdue: 0 },
    items: [{
      id: '2583bd4d-8a22-48da-8a26-10d38da0e6f4', client_id: data.account.id,
      insured_name: 'Synthetic insured', carrier: 'Fixture Carrier', line_of_business: 'Commercial',
      premium: 1250, renewal_on: '2027-01-01', renewal_date: '2027-01-01', status: 'active', review: null,
    }],
  } }));
  await page.goto('/renewals');
  await expect(page.getByText('Swipe horizontally to see more renewal details and actions.')).toBeVisible();
  const action = page.getByRole('button', { name: 'Start review', exact: true });
  await action.focus();
  await expect(action).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByText('Swipe horizontally to see more renewal details and actions.')).toBeHidden();
});

ownerTest('renewal review retains drafts across dismissal and errors and restores focus', async ({ page, data }, testInfo) => {
  const policy = {
    id: '2583bd4d-8a22-48da-8a26-10d38da0e6f4', client_id: data.account.id, account_id: data.account.id,
    insured_name: 'Synthetic insured', carrier: 'Fixture Carrier', line_of_business: 'Commercial',
    premium: 1250, renewal_on: '2027-01-01', renewal_date: '2027-01-01', status: 'active', review: null,
  };
  let attempts = 0;
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/renewals**', async (route) => {
    if (route.request().url().includes('/reviews')) {
      attempts++;
      if (attempts === 1) return route.fulfill({ status: 503, json: { message: 'Renewal review unavailable.' } });
      if (attempts === 2) return route.abort('failed');
      await pending;
      return route.fulfill({ status: 201, json: {} });
    }
    return route.fulfill({ json: {
      window: '30', counts: { '30': 1, '60': 0, '90': 0, overdue: 0 }, items: [policy],
    } });
  });
  await page.route('**/api/policies**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/agency/assignment**', (route) => route.fulfill({ json: { members: [] } }));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/renewals');
  const trigger = page.getByRole('button', { name: 'Start review', exact: true });
  await expect(page.getByRole('region', { name: 'Renewals table; scroll horizontally for details and actions' })).toBeVisible();
  await trigger.click();
  const editor = page.getByRole('dialog', { name: 'Renewal review' });
  await expect(editor.getByLabel('Outcome')).toBeVisible();
  await expect(editor.getByLabel('Owner')).toBeVisible();
  await expect(editor.getByLabel('Follow-up date (optional)')).toBeVisible();
  await expect(editor.getByLabel('Review notes')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('renewal-review-mobile.png') });
  await editor.getByLabel('Review notes').fill('Review the synthetic renewal.');
  page.once('dialog', (warning) => { expect(warning.message()).toMatch(/unsaved changes/i); void warning.dismiss(); });
  await page.keyboard.press('Escape');
  await expect(editor.getByLabel('Review notes')).toHaveValue('Review the synthetic renewal.');
  await editor.getByRole('button', { name: 'Save review' }).click();
  await expect(editor.getByRole('alert')).toContainText('Renewal review unavailable.');
  await expect(editor.getByLabel('Review notes')).toHaveValue('Review the synthetic renewal.');
  await editor.getByRole('button', { name: 'Save review' }).click();
  await expect(editor.getByRole('alert')).toHaveText('Renewal review could not be confirmed. Retry this form.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  try {
    await editor.getByRole('button', { name: 'Save review' }).click();
    await expect(editor.getByLabel('Review notes')).toBeDisabled();
    await expect(editor.getByRole('button', { name: 'Close renewal review' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(editor).toBeVisible();
    release();
    await expect(editor).toHaveCount(0);
    await expect(trigger).toBeFocused();
  } finally {
    release();
  }
});

ownerTest('renewal review surfaces and retries missing owner options', async ({ page, data }) => {
  const policy = {
    id: '2583bd4d-8a22-48da-8a26-10d38da0e6f4', client_id: data.account.id, account_id: data.account.id,
    insured_name: 'Synthetic insured', carrier: 'Fixture Carrier', line_of_business: 'Commercial',
    premium: 1250, renewal_on: '2027-01-01', renewal_date: '2027-01-01', status: 'active', review: null,
  };
  let optionRequests = 0;
  await page.route('**/api/renewals**', (route) => route.fulfill({ json: {
    window: '30', counts: { '30': 1, '60': 0, '90': 0, overdue: 0 }, items: [policy],
  } }));
  await page.route('**/api/policies**', (route) => {
    optionRequests++;
    return optionRequests === 1
      ? route.fulfill({ status: 503, json: { message: 'Unavailable.' } })
      : route.fulfill({ json: [] });
  });
  await page.route('**/api/agency/assignment**', (route) => route.fulfill({ json: { members: [] } }));
  await page.goto('/renewals');
  await page.getByRole('button', { name: 'Start review', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Renewal review' });
  await expect(editor.getByRole('alert')).toContainText('Account policies could not be loaded.');
  await expect(editor.getByRole('button', { name: 'Retry options' })).toBeVisible();
  await editor.getByRole('button', { name: 'Retry options' }).click();
  await expect(editor.getByRole('alert')).toHaveCount(0);
  expect(optionRequests).toBe(2);
  await editor.getByRole('button', { name: 'Cancel' }).click();
});

test('renewal reviews retain owner, outcome, linked next term and history', async ({ page, data }) => {
  const policy = {
    id: '2583bd4d-8a22-48da-8a26-10d38da0e6f4',
    client_id: data.account.id,
    account_id: data.account.id,
    insured_name: 'Renewal Fixture',
    carrier: 'Fixture Carrier',
    line_of_business: 'Commercial',
    premium: 1250,
    renewal_date: '2027-01-01',
    renewal_on: '2027-01-01',
    expiration_date: '2027-01-01',
    status: 'active',
    review: null as MockRenewalReview | null,
  };
  const ownerId = 'c56a96d2-7984-4d19-9520-b3ffdfce651e';
  const nextPolicy = {
    id: '8da289c8-8ccf-4120-b62f-269ed50cfcd0',
    prior_policy_id: policy.id,
    policy_number: 'FIXTURE-NEXT-TERM',
    insured_name: policy.insured_name,
  };
  const counts = { '30': 1, '60': 0, '90': 0, overdue: 0 };

  await page.route('**/api/policies**', async (route) => {
    await route.fulfill({ json: [nextPolicy] });
  });
  await page.route('**/api/agency/assignment**', async (route) => {
    await route.fulfill({ json: { members: [{ user_id: ownerId, email: 'renewal-owner@example.invalid', active: true }] } });
  });
  await page.route('**/api/renewals**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/renewals/reviews') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (route.request().method() === 'POST') {
        expect(body).toMatchObject({
          policy_id: policy.id,
          renewal_term: policy.renewal_on,
          assigned_to: ownerId,
        });
        policy.review = {
          id: '9a1956ea-73c8-440b-90cc-792087676c42',
          policy_id: policy.id,
          account_id: data.account.id,
          renewal_term: policy.renewal_on,
          status: 'in_review',
          assigned_to: ownerId,
          assigned_email: 'renewal-owner@example.invalid',
          notes: String(body.notes),
          follow_up_date: typeof body.follow_up_date === 'string' ? body.follow_up_date : null,
          next_policy_id: null,
          version: 1,
          events: [{
            id: 'renewal-review-created',
            actor_id: 'fixture-agent',
            event_type: 'created',
            from_status: null,
            to_status: 'in_review',
            snapshot: { notes: String(body.notes) },
            created_at: '2026-11-05T12:00:00Z',
          }],
        };
        await route.fulfill({ status: 201, json: policy.review });
        return;
      }

      expect(body.id).toBe(policy.review?.id);
      expect(body.version).toBe(policy.review?.version);
      const previousStatus = policy.review!.status;
      const nextStatus = String(body.status);
      policy.review = {
        ...policy.review!,
        status: nextStatus,
        assigned_to: String(body.assigned_to),
        notes: String(body.notes),
        follow_up_date: typeof body.follow_up_date === 'string' ? body.follow_up_date : null,
        next_policy_id: typeof body.next_policy_id === 'string' ? body.next_policy_id : null,
        version: policy.review!.version + 1,
        events: [...policy.review!.events, {
          id: `renewal-review-${nextStatus}`,
          actor_id: 'fixture-agent',
          event_type: 'status_changed',
          from_status: previousStatus,
          to_status: nextStatus,
          snapshot: { notes: String(body.notes) },
          created_at: '2026-11-05T13:00:00Z',
        }],
      };
      if (nextStatus === 'renewed') expect(body.next_policy_id).toBe(nextPolicy.id);
      await route.fulfill({ json: policy.review });
      return;
    }

    await route.fulfill({
      json: {
        window: '30',
        counts,
        items: [{
          ...policy,
          review: policy.review,
        }],
      },
    });
  });

  await page.goto('/renewals');
  await expect(page.getByText('Renewal Fixture')).toBeVisible();
  await page.getByRole('button', { name: 'Start review', exact: true }).click();
  await page.getByLabel('Owner').selectOption(ownerId);
  await page.getByLabel('Review notes').fill('Compare current terms before renewal.');
  await page.getByLabel('Follow-up date (optional)').fill('2026-12-01');
  await page.getByRole('button', { name: 'Save review', exact: true }).click();
  await expect(page.getByText('In review', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Update review', exact: true }).click();
  await page.getByLabel('Outcome').selectOption('remarketing');
  await page.getByRole('button', { name: 'Save review', exact: true }).click();
  await expect(page.getByText('Remarketing', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Update review', exact: true }).click();
  await page.getByLabel('Outcome').selectOption('renewed');
  await page.getByLabel('Linked issued next term').selectOption(nextPolicy.id);
  await page.getByRole('button', { name: 'Save review', exact: true }).click();
  await expect(page.getByText('Renewed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'History (3)', exact: true }).click();
  await expect(page.getByText('In review to Remarketing')).toBeVisible();
  await expect(page.getByText('Remarketing to Renewed')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Compare current terms before renewal.' })).toHaveCount(3);
});
