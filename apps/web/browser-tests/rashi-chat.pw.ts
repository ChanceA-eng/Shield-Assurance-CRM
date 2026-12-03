import { expect, test } from './workspace-fixtures';

for (const viewport of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 320, height: 640 }] as const) {
  test(`populated scoped chat and document fit ${viewport.name} after reload`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const sourceDocument = { id: 'audit-document', title: 'Synthetic source document', sourceType: 'FILE', sourceUrl: null,
      sourcePublishedAt: null, carrierName: null, stateContext: 'AZ', policyType: null, topic: null, topicTags: [],
      summary: 'Synthetic source summary', status: 'READY', errorMessage: null,
      createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', insights: [] };
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.route('**/api/rashi/documents?**', (route) => route.fulfill({ json: [sourceDocument] }));
    await page.route('**/api/rashi/stats?**', (route) => route.fulfill({ json: { documents: 1, readyDocuments: 1, totalInsights: 0 } }));
    await page.route('**/api/rashi/documents/audit-document', (route) => route.fulfill({ json: sourceDocument }));
    for (const route of [
      { path: '/rashi/state/az', heading: 'AZ Underwriting Chat', image: 'state-chat', chat: true },
      { path: '/rashi/carrier/example-carrier', heading: 'Example Carrier Underwriting Chat', image: 'carrier-chat', chat: true },
      { path: '/rashi/policy/general-liability', heading: 'GENERAL LIABILITY Underwriting Chat', image: 'policy-chat', chat: true },
      { path: '/rashi/document/audit-document', heading: 'Synthetic source document', image: 'document', chat: false },
    ]) {
      await page.goto(route.path);
      await expect(page.getByText('Synthetic source document', { exact: true }).first()).toBeVisible();
      await page.reload();
      await expect(page.getByText('Synthetic source document', { exact: true }).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const heading = page.getByRole('heading', { name: route.heading, exact: true });
      await expect(heading).toBeVisible();
      if (route.chat) {
        const header = page.locator('section').filter({ has: heading });
        const stats = header.getByText('Docs', { exact: true }).locator('..').locator('..');
        const bounds = await stats.evaluate((statsElement) => {
          const section = statsElement.closest('section');
          if (!section) throw new Error('Rashi statistics section is missing');
          const outer = section.getBoundingClientRect();
          const inner = statsElement.getBoundingClientRect();
          return { outerLeft: outer.left, outerRight: outer.right, innerLeft: inner.left, innerRight: inner.right };
        });
        expect(bounds.innerLeft).toBeGreaterThanOrEqual(bounds.outerLeft);
        expect(bounds.innerRight).toBeLessThanOrEqual(bounds.outerRight);
      }
      await page.locator('#crm-main').evaluate((main) => main.scrollTo(0, 0));
      await page.screenshot({ path: testInfo.outputPath(`${route.image}-${viewport.name}.png`), fullPage: true });
    }
  });
}

test('scoped chat preserves a question and permits retry after network and server failures', async ({ page }) => {
  let releaseFirst: () => void = () => {};
  const firstRequest = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let requests = 0;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/rashi/documents?**', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/rashi/stats?**', (route) => route.fulfill({ json: { documents: 0, readyDocuments: 0, totalInsights: 0 } }));
  await page.route('**/api/rashi/chat', async (route) => {
    requests += 1;
    if (requests === 1) {
      await firstRequest;
      await route.abort('failed');
    } else if (requests === 2) {
      await route.fulfill({ status: 503, json: { message: 'Chat is temporarily unavailable.' } });
    } else if (requests === 3) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: 'invalid-json' });
    } else if (requests === 4) {
      await route.fulfill({ json: { answer: 'Incomplete response' } });
    } else {
      await route.fulfill({ json: { answer: 'Synthetic answer', citations: [] } });
    }
  });

  await page.goto('/rashi/state/az');
  const question = page.getByRole('textbox', { name: 'Question for Rashi' });
  expect(await question.locator('..').evaluate((form) => form.scrollWidth <= form.clientWidth)).toBe(true);
  await question.fill('Synthetic question');
  try {
    await question.press('Enter');
    await expect(page.getByRole('button', { name: 'Thinking...' })).toBeDisabled();
    await expect(question).toBeDisabled();
    await expect(page.getByRole('button', { name: 'New Thread' })).toBeDisabled();
  } finally {
    releaseFirst();
  }
  await expect(page.getByRole('alert').filter({ hasText: 'response could not be received' })).toBeVisible();
  await expect(question).toHaveValue('Synthetic question');
  await question.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Chat is temporarily unavailable.' })).toBeVisible();
  await expect(question).toHaveValue('Synthetic question');
  await question.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Rashi returned an unreadable response.' })).toBeVisible();
  await expect(question).toHaveValue('Synthetic question');
  await question.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Rashi returned an invalid response.' })).toBeVisible();
  await expect(question).toHaveValue('Synthetic question');
  await question.press('Enter');
  await expect(page.getByText('Synthetic answer', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic question', { exact: true })).toHaveCount(1);
  await expect(question).toBeEnabled();
  expect(requests).toBe(5);
});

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
