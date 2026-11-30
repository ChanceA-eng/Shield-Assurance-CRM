import { expect, ownerTest, test } from './workspace-fixtures';

const summary = {
  metrics: {
    mtd_written_premium: 120,
    ytd_written_premium: 120,
    active_clients: 1,
    active_policies: 1,
    open_claims: 0,
    open_endorsements: 0,
  },
  premiumTrend: [{ month: 'Nov 2026', premium: 120 }],
  carrierMix: [{ carrier: 'Fixture Carrier', count: 1, premium: 120 }],
  carrierOptions: ['Fixture Carrier'],
  claimsStatus: [],
  leadPipeline: [],
  reportCards: [],
  drilldowns: { policies: [], claims: [], endorsements: [], leads: [] },
};

test('reports paginate complete filtered drilldowns and expose a full CSV export', async ({ page }) => {
  const detailRequests: URL[] = [];
  await page.route('**/api/reports?**', (route) => route.fulfill({ json: summary }));
  await page.route('**/api/reports/production?**', (route) => {
    const url = new URL(route.request().url());
    detailRequests.push(url);
    const pageNumber = Number(url.searchParams.get('page') ?? '1');
    return route.fulfill({ json: {
      rows: [{
        id: `policy-${pageNumber}`,
        account_id: '00000000-0000-4000-8000-000000000001',
        insured_name: `Insured ${pageNumber}`,
        carrier: 'Fixture Carrier',
        premium: 120,
        effective_date: '2026-11-02',
        renewal_date: '2027-11-02',
        status: 'active',
      }],
      page: pageNumber,
      pageSize: 1,
      total: 26,
      pageCount: 26,
      filters: { start: '2026-01-01', end: '2026-11-02' },
    } });
  });

  await page.goto('/reports/production');
  await expect(page.getByRole('heading', { name: 'Production Report', exact: true })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Insured 1', exact: true })).toHaveAttribute(
    'href',
    '/clients/00000000-0000-4000-8000-000000000001?context_type=policy&context_id=policy-1',
  );
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Insured 2', exact: true })).toBeVisible();
  await page.getByLabel('Carrier filter').selectOption('Fixture Carrier');
  await expect.poll(() => detailRequests.at(-1)?.searchParams.get('carrier')).toBe('Fixture Carrier');
  await expect(page.getByRole('link', { name: 'Export full CSV', exact: true })).toHaveAttribute(
    'href',
    '/api/reports/production?range=ytd&carrier=Fixture+Carrier&format=csv',
  );
});

test('report detail keeps its table structure visible while requests are pending', async ({ page }) => {
  let releaseSummary: () => void = () => {};
  let releaseDetails: () => void = () => {};
  const summaryGate = new Promise<void>((resolve) => { releaseSummary = resolve; });
  const detailGate = new Promise<void>((resolve) => { releaseDetails = resolve; });

  await page.route('**/api/reports?**', async (route) => {
    await summaryGate;
    await route.fulfill({ json: summary });
  });
  await page.route('**/api/reports/production?**', async (route) => {
    await detailGate;
    await route.fulfill({ json: {
      rows: [], page: 1, pageSize: 25, total: 0, pageCount: 0,
      filters: { start: '2026-01-01', end: '2026-12-31' },
    } });
  });

  try {
    await page.goto('/reports/production');
    await expect(page.getByRole('heading', { name: 'Production Report', exact: true })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Premium Trend', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Matching records', exact: true })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Insured', exact: true })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Status', exact: true })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Production Report matching records' })).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText('No matching records.')).toHaveCount(0);
    await expect(page.getByText('Loading report summary', { exact: true })).toBeAttached();
    await expect(page.getByText('Loading matching records', { exact: true })).toBeAttached();
  } finally {
    releaseSummary();
    releaseDetails();
  }

  await expect(page.getByText('No matching records.')).toBeVisible();
});

test('unknown report names show the not-found page', async ({ page }) => {
  await page.goto('/reports/not-a-report');
  await expect(page.getByRole('heading', { name: '404', exact: true })).toBeVisible();
});

ownerTest('owner integration status summarizes providers without exposing credentials', async ({ page, settingsOwner }) => {
  void settingsOwner;
  await page.route('**/api/settings/integrations?**', (route) => route.fulfill({ json: {
    integrations: [
      { id: 'database', name: 'CRM database', state: 'healthy', detail: 'Connected and responding.' },
      { id: 'resend', name: 'Email delivery (Resend)', state: 'configured', detail: 'Sending domain pending verification.' },
      { id: 'gmail', name: 'Agent Gmail', state: 'healthy', detail: '1 of 1 active mailboxes connected.', connections: [
        { email: 'agent@example.invalid', status: 'connected', last_sync_at: '2026-11-02T18:00:00Z', watch_expires_at: '2026-11-03T18:00:00Z', bootstrap_complete: true },
      ] },
      { id: 'openai', name: 'AI assistance (OpenAI)', state: 'missing', detail: 'AI features that require a provider key are unavailable.' },
    ],
  } }));

  await page.goto('/settings?tab=integrations');
  await expect(page.getByText('CRM database', { exact: true })).toBeVisible();
  await expect(page.getByText('Connected', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Sending domain pending verification.', { exact: true })).toBeVisible();
  await expect(page.getByText('agent@example.invalid', { exact: true })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/(?:sk-|AIza|Bearer )/);
});

ownerTest('detail charts use the right data and empty results are explicit', async ({ page, settingsOwner }) => {
  void settingsOwner;
  await page.route('**/api/reports?**', (route) => route.fulfill({ json: summary }));
  await page.route('**/api/reports/*?**', (route) => route.fulfill({ json: {
    rows: [], page: 1, pageSize: 25, total: 0, pageCount: 0,
    filters: { start: '2026-01-01', end: '2026-12-31', renewalStart: '2026-01-01', renewalEnd: '2026-12-31' },
  } }));
  for (const [slug, heading] of [
    ['production', 'Premium Trend'], ['claims', 'Claims Status'],
    ['leads', 'Lead Pipeline'], ['carriers', 'Carrier Mix'],
  ]) {
    await page.goto(`/reports/${slug}`);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(page.getByText('No matching records.')).toBeVisible();
  }
  for (const slug of ['renewals', 'endorsements']) {
    await page.goto(`/reports/${slug}`);
    await expect(page.getByText('No matching records.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Claims Status', exact: true })).toHaveCount(0);
  }
});

ownerTest('detail failure does not display stale records or a false empty state', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let failDetails = true;
  await page.route('**/api/reports?**', (route) => route.fulfill({ json: summary }));
  await page.route('**/api/reports/production?**', (route) => {
    const range = new URL(route.request().url()).searchParams.get('range');
    return route.fulfill(range === 'mtd' && failDetails ? { status: 503, json: { message: 'Details unavailable.' } } : { json: {
      rows: [{ id: 'one', account_id: null, insured_name: 'Example insured', carrier: 'Fixture Carrier', premium: 120, effective_date: '2026-01-01', status: 'active' }],
      page: 1, pageSize: 25, total: 1, pageCount: 1, filters: { start: '2026-01-01', end: '2026-12-31' },
    } });
  });
  await page.goto('/reports/production');
  await expect(page.getByText('Example insured')).toBeVisible();
  await page.getByLabel('Reporting period').selectOption('mtd');
  await expect(page.getByRole('alert').filter({ hasText: 'Details unavailable.' })).toBeVisible();
  await expect(page.getByText('Example insured')).toHaveCount(0);
  await expect(page.getByText('No matching records.')).toHaveCount(0);
  failDetails = false;
  await page.getByRole('button', { name: 'Retry matching records' }).click();
  await expect(page.getByText('Example insured')).toBeVisible();
});

ownerTest('reports hide old results after a failed refresh and can recover', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let fail = false;
  await page.route('**/api/reports?**', (route) => route.fulfill(fail
    ? { status: 503, json: { message: 'Reports temporarily unavailable.' } }
    : { json: summary }));
  await page.goto('/reports');
  await expect(page.getByText('$120').first()).toBeVisible();
  fail = true;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Reports temporarily unavailable.' })).toBeVisible();
  await expect(page.getByText('$120')).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('$120').first()).toBeVisible();
});

ownerTest('a slower earlier report request cannot overwrite the selected period', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let releaseEarlier: () => void = () => {};
  const earlierResponse = new Promise<void>((resolve) => { releaseEarlier = resolve; });
  await page.route('**/api/reports?**', async (route) => {
    const range = new URL(route.request().url()).searchParams.get('range');
    if (range === 'ytd') await earlierResponse;
    await route.fulfill({ json: { ...summary, metrics: { ...summary.metrics, mtd_written_premium: range === 'ytd' ? 999 : range === 'qtd' ? 222 : 120 } } });
  });
  await page.goto('/reports');
  await expect(page.getByText('$120').first()).toBeVisible();
  const earlierRequest = page.waitForRequest((request) => request.url().includes('/api/reports?range=ytd'));
  await page.getByLabel('Reporting period').selectOption('ytd');
  await earlierRequest;
  await page.getByLabel('Reporting period').selectOption('qtd');
  await expect(page.getByText('$222').first()).toBeVisible();
  const earlierFinished = page.waitForResponse((response) => response.url().includes('/api/reports?range=ytd'));
  releaseEarlier();
  await earlierFinished;
  await page.waitForTimeout(100);
  await expect(page.getByText('$999')).toHaveCount(0);
  await expect(page.getByText('$222').first()).toBeVisible();
});
