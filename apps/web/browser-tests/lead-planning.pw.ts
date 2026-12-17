import { expect, test } from '@playwright/test';

test('pipeline shows computed annual estimates and marks incomplete totals', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/browser-tests/lead-planning-harness.html');
  await expect(page.getByText('$1.5K est.')).toBeVisible();
  await expect(page.getByText(/inferred/i)).toHaveCount(0);
  await expect(page.getByText('Shown: partial (1 missing)')).toBeVisible();
  await expect(page.getByText('$9K', { exact: true })).toHaveCount(0);
  await expect(page.getByText('$5K', { exact: true })).toHaveCount(0);
});

test('lead page displays automatic estimates separately from recorded premiums', async ({ page }) => {
  const lead = { id: 'one', full_name: 'Synthetic lead', status: 'new', source: 'referral',
    line_of_business: 'Auto', estimated_premium: 9000, created_at: '2026-01-01' };
  await page.route('**/node_modules/.vite/deps/next_server.js*', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: 'export default {};' }));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/leads') return route.fulfill({ json: [lead] });
    if (url.pathname === '/api/leads/planning-estimates') return route.fulfill({ json: {
      count: 1, total: 1471.24, partial_total: 1471.24, missing: 0, estimates: [{ id: 'one', amount: 1471.24, inferred: true }],
    } });
    if (url.pathname === '/api/leads/stats') return route.fulfill({ json: { active: 1, won: 0, lost: 0, inactive: 0 } });
    if (url.pathname === '/api/agency/time-zone') return route.fulfill({ json: { time_zone: 'America/Phoenix' } });
    if (url.pathname === '/api/tasks') return route.fulfill({ json: [] });
    return route.fulfill({ json: { items: [], total: 0, page: 0 } });
  });

  await page.goto('/browser-tests/lead-planning-page-harness.html?view=list');
  await expect(page.getByText('Est. $1,471.24')).toBeVisible();
  await expect(page.getByText(/inferred/i)).toHaveCount(0);
  const active = page.getByRole('button', { name: /All Active/ });
  const total = page.getByText('Est. $1,471.24');
  await page.setViewportSize({ width: 390, height: 844 });
  const activeBox = await active.boundingBox();
  const totalBox = await total.boundingBox();
  expect(activeBox && totalBox && totalBox.x > activeBox.x + activeBox.width && totalBox.x + totalBox.width <= 390).toBeTruthy();
  const row = page.getByRole('row').filter({ hasText: 'Synthetic lead' });
  await expect(row.getByText('$1,471.24')).toBeVisible();
  await expect(row.getByText('$9,000')).toHaveCount(0);
  await row.getByRole('button', { name: 'Edit Synthetic lead' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit Lead' }).getByLabel('Recorded premium ($)')).toHaveValue('9000');
  const unchanged = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/leads' && request.method() === 'PATCH');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  expect((await unchanged).postDataJSON()).not.toHaveProperty('estimated_premium');
  await row.getByRole('button', { name: 'Edit Synthetic lead' }).click();
  await page.getByRole('dialog', { name: 'Edit Lead' }).getByLabel('Recorded premium ($)').fill('8500');
  const changed = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/leads' && request.method() === 'PATCH');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  expect((await changed).postDataJSON()).toMatchObject({ estimated_premium: '8500' });
  await page.goto('/browser-tests/lead-planning-page-harness.html?view=queue');
  await expect(page.getByRole('region', { name: 'Lead opportunities' })).toBeVisible();
  await page.getByText('Business reviews and next actions').click();
  await expect(page.getByRole('button', { name: 'Refresh business reviews' })).toBeVisible();
});

test('keeps estimates stable during background refresh and clears them for a different filter', async ({ page }) => {
  const lead = { id: 'one', full_name: 'Synthetic lead', status: 'new', source: 'referral',
    line_of_business: 'Auto', created_at: '2026-01-01' };
  let estimates = 0;
  let holdRefresh = false;
  let releaseRefresh: (() => void) | undefined;
  const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  await page.route('**/node_modules/.vite/deps/next_server.js*', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: 'export default {};' }));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/leads') return route.fulfill({ json: [lead] });
    if (url.pathname === '/api/leads/planning-estimates') {
      estimates += 1;
      if (holdRefresh) await refreshGate;
      return route.fulfill({ json: { count: 1, total: 1471.24, partial_total: 1471.24, missing: 0,
        estimates: [{ id: 'one', amount: 1471.24, inferred: false }] } });
    }
    if (url.pathname === '/api/leads/stats') return route.fulfill({ json: { active: 1, won: 0, lost: 0, inactive: 0 } });
    if (url.pathname === '/api/agency/time-zone') return route.fulfill({ json: { time_zone: 'America/Phoenix' } });
    if (url.pathname === '/api/tasks') return route.fulfill({ json: [] });
    return route.fulfill({ json: { items: [], total: 0, page: 0 } });
  });
  await page.goto('/browser-tests/lead-planning-page-harness.html?view=list');
  await expect(page.getByText('Est. $1,471.24')).toBeVisible();
  holdRefresh = true;
  const previousEstimates = estimates;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => estimates).toBeGreaterThan(previousEstimates);
  await expect(page.getByText('Est. $1,471.24')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Synthetic lead' }).getByText('$1,471.24')).toBeVisible();
  await page.getByRole('button', { name: /Prospects/ }).click();
  await expect(page.getByText('Est. Loading...')).toBeVisible();
  releaseRefresh?.();
});

test('opens the editor to add missing coverage', async ({ page }) => {
  let lead: { id: string; full_name: string; status: string; source: string; line_of_business: string | null; created_at: string } =
    { id: 'missing', full_name: 'Coverage needed', status: 'new', source: 'referral', line_of_business: null, created_at: '2026-01-01' };
  await page.route('**/node_modules/.vite/deps/next_server.js*', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: 'export default {};' }));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/leads') {
      if (route.request().method() === 'PATCH') lead = { ...lead, ...route.request().postDataJSON() };
      return route.fulfill({ json: route.request().method() === 'PATCH' ? lead : [lead] });
    }
    if (url.pathname === '/api/leads/planning-estimates') return route.fulfill({ json: lead.line_of_business ? {
      count: 1, total: 1471.24, partial_total: 1471.24, missing: 0,
      estimates: [{ id: 'missing', amount: 1471.24, inferred: false }],
    } : { count: 1, total: 1809.62, partial_total: 1809.62, missing: 0,
      estimates: [{ id: 'missing', amount: 1809.62, inferred: true, issue: 'missing_coverage' }] } });
    if (url.pathname === '/api/leads/stats') return route.fulfill({ json: { active: 1, won: 0, lost: 0, inactive: 0 } });
    if (url.pathname === '/api/agency/time-zone') return route.fulfill({ json: { time_zone: 'America/Phoenix' } });
    if (url.pathname === '/api/tasks') return route.fulfill({ json: [] });
    return route.fulfill({ json: { items: [], total: 0, page: 0 } });
  });
  await page.goto('/browser-tests/lead-planning-page-harness.html?view=list');
  await expect(page.getByRole('row').filter({ hasText: 'Coverage needed' }).getByText('$1,809.62')).toBeVisible();
  await page.getByRole('button', { name: 'Add coverage' }).click();
  await page.getByRole('dialog', { name: 'Edit Lead' }).getByLabel('Line of Business').fill('Auto');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Coverage needed' }).getByText('$1,471.24')).toBeVisible();
});
