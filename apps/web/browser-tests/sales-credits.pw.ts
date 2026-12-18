import { expect, test } from '@playwright/test';

const agent = '11111111-1111-4111-8111-111111111111';
const policy = '22222222-2222-4222-8222-222222222222';
const requestId = '33333333-3333-4333-8333-333333333333';
const member = { user_id: agent, team_name: 'Agent', email: 'agent@example.invalid', active: true };
const request = { id: requestId, submitted_by: agent, insured_name: 'Example insured', policy_number: 'ABC',
  carrier: 'Carrier', bound_on: '2026-01-02', written_premium: 125, status: 'pending', decline_reason: null, seller_user_id: null };

test('agent submits sale without account assignment on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let submitted: Record<string, unknown> | null = null;
  await page.route('**/api/sales-credit-requests**', (route) => {
    if (route.request().method() === 'POST') { submitted = route.request().postDataJSON(); return route.fulfill({ json: { id: requestId } }); }
    return route.fulfill({ json: { reviewer: false, actor: agent, members: [], rows: [], more: false } });
  });

  await page.goto('/browser-tests/sales-credits-harness.html');
  await page.getByRole('button', { name: 'Report a sale' }).click();
  await page.getByLabel('Insured').fill('Example insured');
  await page.getByLabel('Policy number').fill('ABC');
  await page.getByLabel('Carrier').fill('Carrier');
  await page.getByLabel('Bind date').fill('2026-01-02');
  await page.getByLabel('Written premium').fill('125');
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByText('Sale sent for approval.')).toBeVisible();
  expect(submitted).toMatchObject({ insured: 'Example insured', number: 'ABC', carrier: 'Carrier', premium: 125 });
  await expect(page.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('agents can see whether an approved sale was credited to them', async ({ page }) => {
  await page.route('**/api/sales-credit-requests**', (route) => route.fulfill({ json: { reviewer: false, actor: agent, members: [],
    rows: [{ ...request, status: 'approved', seller_user_id: agent }], more: false } }));
  await page.goto('/browser-tests/sales-credits-harness.html');
  await page.getByRole('button', { name: /^approved$/i }).click();
  await expect(page.getByText('Approved for you')).toBeVisible();
});

test('admin matches a sale to a policy and sees existing credit before approving', async ({ page }) => {
  let decision: unknown;
  await page.route('**/api/sales-credit-requests**', (route) => {
    if (route.request().method() === 'PATCH') { decision = route.request().postDataJSON(); return route.fulfill({ json: { reviewed: true } }); }
    if (new URL(route.request().url()).searchParams.get('section') === 'policies') return route.fulfill({ json: {
      policies: [{ id: policy, insured_name: 'Example insured', carrier: 'Carrier', policy_number: 'ABC',
        policy_sales_credits: { seller_user_id: agent, bound_on: '2026-01-01', written_premium: 100, revision: 3 } }], more: false,
    } });
    return route.fulfill({ json: { reviewer: true, actor: agent, members: [member], rows: [request], more: false } });
  });
  await page.goto('/browser-tests/sales-credits-harness.html');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Find policy' }).click();
  await page.getByRole('button', { name: 'Example insured · Carrier · ABC' }).click();
  await expect(page.getByText('Approval replaces it.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Approve credit' }).click();
  await expect.poll(() => decision).toMatchObject({ id: requestId, outcome: 'approved', policy, seller: agent, revision: 3 });
});
