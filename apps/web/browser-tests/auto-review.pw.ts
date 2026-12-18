import { test, expect } from '@playwright/test';

test('reviews recorded facts and saves an exception without showing explanatory copy', async ({ page }) => {
  let saved: Record<string, unknown> | null = null;
  await page.route('**/api/personal-auto-readiness?**', async (route) => {
    if (route.request().method() === 'POST') {
      saved = route.request().postDataJSON();
      await route.fulfill({ json: { saved: true } });
      return;
    }
    await route.fulfill({ json: {
      fingerprint: 'a'.repeat(64), canMarkReady: false, decision: null, history: [],
      snapshot: { items: [{ label: 'Vehicles', recorded: false, evidence: '0 vehicle(s)' }],
        warnings: [{ id: 'warning', message: 'Link an account to review quote documents.', evidence: '' }], documentReviewAvailable: false },
    } });
  });
  await page.goto('/browser-tests/auto-review-harness.html');
  await expect(page.getByText('This records an agent')).toHaveCount(0);
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByText('Vehicles:')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark ready' })).toBeDisabled();
  await page.getByRole('button', { name: 'Record exception' }).click();
  await page.getByLabel('Exception reason').fill('Reviewed with the agent');
  await page.getByRole('button', { name: 'Save exception' }).click();
  await expect.poll(() => saved).toMatchObject({ decision: 'exception', reason: 'Reviewed with the agent', fingerprint: 'a'.repeat(64) });
  await page.getByRole('button', { name: 'About personal auto review' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('not carrier approval');
});

test('shows an explicit retry when review loading fails', async ({ page }) => {
  let failed = false;
  await page.route('**/api/personal-auto-readiness?**', async (route) => {
    if (!failed) { failed = true; await route.fulfill({ status: 503, json: { message: 'Review unavailable.' } }); return; }
    await route.fulfill({ json: { fingerprint: 'b'.repeat(64), canMarkReady: true, decision: null, history: [],
      snapshot: { items: [], warnings: [], documentReviewAvailable: true } } });
  });
  await page.goto('/browser-tests/auto-review-harness.html');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Review unavailable.');
  await page.getByRole('alert').getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('button', { name: 'Mark ready' })).toBeEnabled();
});
