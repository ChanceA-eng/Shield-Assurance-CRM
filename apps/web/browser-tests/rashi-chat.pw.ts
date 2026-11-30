import { expect, test } from './workspace-fixtures';

test('scoped chat shows unknown counts and retries failed source data', async ({ page }) => {
  let releaseStats: () => void = () => {};
  const statsGate = new Promise<void>((resolve) => { releaseStats = resolve; });
  let failStats = true;
  await page.route('**/api/rashi/documents?**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/rashi/stats?**', async (route) => {
    if (failStats) {
      await statsGate;
      await route.fulfill({ status: 503, json: { message: 'Unavailable' } });
      return;
    }
    await route.fulfill({ json: { documents: 3, readyDocuments: 2, totalInsights: 5 } });
  });

  try {
    await page.goto('/rashi/state/az');
    await expect(page.getByText('Ask about carrier appetite, exclusions, eligibility, or coverage. When available, answers include source citations.', { exact: true })).toBeVisible();
    await expect(page.locator('main')).not.toContainText('Shalom!');
    await expect(page.locator('main')).not.toContainText('indexed knowledge base');
    const navigation = page.getByRole('main').getByRole('navigation');
    await expect(navigation.getByRole('link', { name: 'Knowledge Center', exact: true })).toHaveAttribute('href', '/rashi');
    await expect(navigation).not.toContainText('State · AZ');
    await expect(page.getByRole('status').filter({ hasText: 'Loading source documents' })).toBeVisible();
    await expect(page.getByText('No documents in this scope.', { exact: true })).toHaveCount(0);
    await expect(page.getByText('—', { exact: true })).toHaveCount(3);
  } finally {
    releaseStats();
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Rashi document counts could not be loaded.' })).toBeVisible();
  await expect(page.getByText('No documents in this scope.', { exact: true })).toHaveCount(0);
  failStats = false;
  await page.getByRole('button', { name: 'Retry sources' }).click();
  await expect(page.getByText('No documents in this scope.', { exact: true })).toBeVisible();
  await expect(page.getByText('3', { exact: true })).toBeVisible();
  await expect(page.getByText('5', { exact: true })).toBeVisible();
});

test('scoped chat reports a source network failure instead of loading indefinitely', async ({ page }) => {
  await page.route('**/api/rashi/documents?**', (route) => route.abort('failed'));
  await page.route('**/api/rashi/stats?**', (route) => route.fulfill({ json: {
    documents: 0, readyDocuments: 0, totalInsights: 0,
  } }));

  await page.goto('/rashi/state/az');
  await expect(page.getByRole('alert').filter({ hasText: 'Check your connection' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry sources' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Loading source documents' })).toHaveCount(0);
  await expect(page.getByText('No documents in this scope.', { exact: true })).toHaveCount(0);
});

test('a slower earlier topic request cannot replace the selected topic', async ({ page }) => {
  let releaseEarlier: () => void = () => {};
  const earlierGate = new Promise<void>((resolve) => { releaseEarlier = resolve; });
  const document = (id: string, topic: string) => ({
    id, title: id, topic, sourceType: 'FILE', sourceUrl: null, sourcePublishedAt: null,
    carrierName: null, stateContext: 'AZ', policyType: null, status: 'READY', updatedAt: '2026-01-01T00:00:00Z',
  });
  await page.route('**/api/rashi/documents?**', (route) => {
    const topic = new URL(route.request().url()).searchParams.get('topic');
    return route.fulfill({ json: topic ? [document(topic, topic)] : [document('First document', 'First'), document('Second document', 'Second')] });
  });
  await page.route('**/api/rashi/stats?**', async (route) => {
    const topic = new URL(route.request().url()).searchParams.get('topic');
    if (topic === 'First') await earlierGate;
    await route.fulfill({ json: { documents: topic === 'First' ? 111 : topic === 'Second' ? 222 : 2, readyDocuments: 0, totalInsights: 0 } });
  });

  try {
    await page.goto('/rashi/state/az');
    const earlierStarted = page.waitForRequest((request) => request.url().includes('topic=First') && request.url().includes('/api/rashi/stats'));
    await page.getByRole('button', { name: 'First', exact: true }).click();
    await earlierStarted;
    await page.getByRole('button', { name: 'Second', exact: true }).click();
    await expect(page.getByText('222', { exact: true })).toBeVisible();
    const earlierFinished = page.waitForResponse((response) => response.url().includes('topic=First') && response.url().includes('/api/rashi/stats'));
    releaseEarlier();
    await earlierFinished;
    await expect(page.getByText('111', { exact: true })).toHaveCount(0);
    await expect(page.getByText('222', { exact: true })).toBeVisible();
  } finally {
    releaseEarlier();
  }
});

test('Rashi document loading keeps its layout and retries a failed document request', async ({ page }) => {
  let releaseFirst: () => void = () => {};
  const firstRequest = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let requests = 0;
  await page.route('**/api/rashi/documents/document-retry', async (route) => {
    requests += 1;
    if (requests === 1) {
      await firstRequest;
      await route.fulfill({ status: 503, json: { message: 'Document could not be loaded.' } });
      return;
    }
    await route.fulfill({ json: {
      id: 'document-retry',
      title: 'Rashi source document',
      sourceType: 'FILE',
      sourceUrl: null,
      sourcePublishedAt: null,
      carrierName: null,
      stateContext: 'AZ',
      policyType: null,
      topic: null,
      topicTags: [],
      summary: null,
      status: 'READY',
      errorMessage: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      insights: [],
    } });
  });

  try {
    await page.goto('/rashi/document/document-retry');
    await expect(page.getByRole('status').filter({ hasText: 'Loading document' })).toBeAttached();
  } finally {
    releaseFirst();
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Document could not be loaded.' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry document', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rashi source document', exact: true })).toBeVisible();
  expect(requests).toBe(2);
});

test('Knowledge Center keeps its asset grid structure and retries a failed asset request', async ({ page }) => {
  let releaseFirst: () => void = () => {};
  const firstRequest = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let failAssets = true;
  await page.route('**/api/assets/list', async (route) => {
    if (failAssets) {
      await firstRequest;
      await route.fulfill({ status: 503, json: { message: 'Knowledge Center assets could not be loaded.' } });
      return;
    }
    await route.fulfill({ json: { assets: [{
      id: 'asset-retry',
      title: 'Carrier underwriting guide',
      type: 'pdf',
      category: 'carrier_appetite',
      url: null,
      sourcePublishedAt: null,
      indexed: true,
      internal: false,
      updatedAt: '2026-01-01T00:00:00Z',
    }] } });
  });

  try {
    await page.goto('/rashi');
    await expect(page.getByRole('status').filter({ hasText: 'Loading assets' })).toBeAttached();
  } finally {
    releaseFirst();
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Assets could not be loaded. Try again.' })).toBeVisible();
  failAssets = false;
  await page.getByRole('button', { name: 'Retry assets', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Carrier underwriting guide', exact: true })).toBeVisible();
});
