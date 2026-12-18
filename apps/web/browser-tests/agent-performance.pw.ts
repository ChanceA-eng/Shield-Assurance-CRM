import { expect, test } from '@playwright/test';

test('admin reviews, exports and records explicit sales credits on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let saved: unknown;
  const member = { user_id: '11111111-1111-4111-8111-111111111111', team_name: 'Agent', email: 'agent@example.invalid', active: true };
  const policy = { id: '22222222-2222-4222-8222-222222222222', insured_name: 'Example insured', carrier: 'Carrier',
    premium: 125, effective_date: '2026-01-01', policy_sales_credits: null };
  await page.route('**/api/reports/agent-performance**', (route) => {
    const request = route.request();
    if (request.method() === 'POST') { saved = request.postDataJSON(); return route.fulfill({ json: { credit: { revision: 1 } } }); }
    if (new URL(request.url()).searchParams.get('section') === 'policies') return route.fulfill({ json: { members: [member], policies: [policy], hasMore: false } });
    return route.fulfill({ json: { filters: { start: '2026-12-01', end: '2026-12-17' }, members: [member], rows: [{
      id: member.user_id, name: 'Agent', active: true, rank: 1, premium: 125, onTime: 2, timed: 4, untimed: 1,
      policies: [{ policy_id: policy.id, seller_user_id: member.user_id, bound_on: '2026-12-01', written_premium: 125, revision: 1,
        policies: { ...policy, client_id: null, status: 'issued' } }],
    }] } });
  });
  await page.goto('/browser-tests/agent-performance-harness.html');
  await expect(page.getByText('50% (2/4)')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Export CSV', exact: true })).toHaveAttribute('href', /range=mtd&carrier=Carrier&agent=all&format=csv/);
  await expect(page.getByRole('link', { name: 'Export policies CSV' })).toHaveAttribute('href', /format=policies-csv/);
  await page.getByLabel('Performance agent').selectOption(member.user_id);
  await expect(page.getByRole('link', { name: 'Export CSV', exact: true })).toHaveAttribute('href', new RegExp(`agent=${member.user_id}&format=csv`));
  await expect(page.getByText('50% (2/4)')).toBeVisible();
  await page.getByLabel('Performance agent').selectOption('all');
  await expect(page.getByText('50% (2/4)')).toBeVisible();
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page.getByText('Example insured', { exact: false })).toBeVisible();
  await expect(page.getByText(/2 on time \/ 4 timed; 1 without timing data/)).toBeVisible();
  await page.getByRole('button', { name: 'Distribution' }).click();
  await expect(page.getByText('Recorded premium distribution')).toBeVisible();
  await page.getByRole('button', { name: 'Record sales credit' }).click();
  await page.getByRole('button', { name: /Example insured.*no credit recorded/ }).click();
  await page.getByLabel('Selling agent').selectOption(member.user_id);
  await page.getByLabel('Bind date').fill('2026-12-01');
  await page.getByLabel('Written premium').fill('125.25');
  await page.getByRole('button', { name: 'Save credit' }).click();
  await expect.poll(() => saved).toEqual({ policyId: policy.id, sellerId: member.user_id, boundOn: '2026-12-01', premium: 125.25, revision: 0 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('does not expose the leaderboard when access is denied', async ({ page }) => {
  await page.route('**/api/reports/agent-performance**', (route) => route.fulfill({ status: 403, json: { message: 'Administrator access is required.' } }));
  await Promise.all([page.waitForResponse('**/api/reports/agent-performance**'), page.goto('/browser-tests/agent-performance-harness.html')]);
  await expect(page.getByRole('region', { name: 'Team / Agent Performance' })).toHaveCount(0);
});

test('reports period and carrier controls drive leaderboard and export filters', async ({ page }) => {
  const requests: URL[] = [];
  await page.route('**/api/reports?**', (route) => route.fulfill({ json: {
    metrics: { mtd_written_premium: 0, active_clients: 0, active_policies: 0, open_claims: 0, open_endorsements: 0 },
    premiumTrend: [], carrierMix: [], carrierOptions: ['Carrier'], claimsStatus: [], leadPipeline: [],
    drilldowns: { policies: [], claims: [], endorsements: [], leads: [] },
  } }));
  await page.route('**/api/reports/agent-performance?**', (route) => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({ json: { filters: { start: '2026-10-01', end: '2026-12-17' }, members: [], rows: [] } });
  });
  await page.goto('/browser-tests/reports-harness.html');
  await expect(page.getByRole('heading', { name: 'Team / Agent Performance' })).toBeVisible();
  await page.getByLabel('Reporting period').selectOption('qtd');
  await page.getByLabel('Carrier filter').selectOption('Carrier');
  await expect.poll(() => requests.at(-1)?.searchParams.get('range')).toBe('qtd');
  await expect.poll(() => requests.at(-1)?.searchParams.get('carrier')).toBe('Carrier');
  await expect(page.getByRole('link', { name: 'Export CSV', exact: true })).toHaveAttribute('href', /range=qtd&carrier=Carrier&agent=all&format=csv/);
});
