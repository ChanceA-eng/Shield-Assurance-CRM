import { expect, ownerTest } from './workspace-fixtures';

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
