import { test, expect } from '@playwright/test';

test('shows actionable lead evidence and opens the selected lead on mobile', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/leads/opportunities?**', (route) => {
    requests.push(route.request().url());
    return route.fulfill({ json: { page: 0, total: 1, items: [{ lead_id: 'synthetic', lead_name: 'Synthetic lead',
      linked_account: false, priority: { category: 'recorded_exposure', reason: 'Recorded assets to review', renewal_date: null },
      suggestions: [{ title: 'Review auto coverage', evidence: '2 vehicles are recorded on the lead.',
        next_step: 'Confirm vehicle use and coverage held elsewhere.' }] }] } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/browser-tests/lead-opportunities-harness.html');
  const region = page.getByRole('region', { name: 'Lead opportunities' });
  await expect(region.getByText('2 vehicles are recorded on the lead.', { exact: false })).toBeVisible();
  await region.getByRole('button', { name: 'Synthetic lead' }).click();
  await expect(page.getByText('Opened: synthetic')).toBeVisible();
  await page.getByRole('button', { name: 'My leads' }).click();
  await expect.poll(() => requests.some((url) => new URL(url).searchParams.get('owner') === 'mine')).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows a failed read and retries it', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/leads/opportunities?**', (route) => {
    calls += 1;
    return calls === 1 ? route.fulfill({ status: 503, json: { message: 'Data unavailable' } })
      : route.fulfill({ json: { page: 0, total: 0, items: [] } });
  });
  await page.goto('/browser-tests/lead-opportunities-harness.html');
  const region = page.getByRole('region', { name: 'Lead opportunities' });
  await expect(region.getByRole('alert')).toContainText('Data unavailable');
  await region.getByRole('button', { name: 'Retry' }).click();
  await expect(region.getByText('No recorded coverage opportunities on this page.')).toBeVisible();
});

test('groups accessible linked leads while preserving each lead action', async ({ page }) => {
  await page.route('**/api/leads/opportunities?**', (route) => route.fulfill({ json: {
    page: 0, total: 2, total_groups: 1, decision_warning: null, linked_account_assets_limited: false,
    items: ['one', 'two'].map((id) => ({ lead_id: id, lead_name: `Lead ${id}`, linked_account: true,
      accessible_account: { id: 'account', name: 'Example account' },
      priority: { category: 'coverage_review', reason: 'Coverage review', renewal_date: null },
      suggestions: [{ type: 'requested_coverage', title: 'Review requested coverage',
        evidence: 'Recorded interest: Home.', next_step: 'Confirm needs.' }] })),
  } }));
  await page.goto('/browser-tests/lead-opportunities-harness.html');
  const region = page.getByRole('region', { name: 'Lead opportunities' });
  await expect(region.getByRole('link', { name: 'Example account' })).toHaveAttribute('href', '/clients/account');
  await expect(region.getByText('2 leads', { exact: false }).last()).toBeVisible();
  await region.getByRole('button', { name: 'Lead two' }).click();
  await expect(page.getByText('Opened: two')).toBeVisible();
  await expect(region.getByText('Review requested coverage:', { exact: false })).toHaveCount(2);
});

test('can return from a page that becomes empty after reviews', async ({ page }) => {
  await page.route('**/api/leads/opportunities?**', (route) => {
    const currentPage = Number(new URL(route.request().url()).searchParams.get('page'));
    return route.fulfill({ json: { page: currentPage, total: currentPage ? 1 : 26, total_groups: currentPage ? 1 : 26,
      decision_warning: null, linked_account_assets_limited: false,
      items: currentPage ? [] : [{ lead_id: 'one', lead_name: 'Lead one', linked_account: false,
        priority: { category: 'discovery', reason: 'Needs discovery', renewal_date: null }, suggestions: [] }] } });
  });
  await page.goto('/browser-tests/lead-opportunities-harness.html');
  const region = page.getByRole('region', { name: 'Lead opportunities' });
  await region.getByRole('button', { name: 'Next' }).click();
  await expect(region.getByText('No recorded coverage opportunities on this page.')).toBeVisible();
  await region.getByRole('button', { name: 'Previous' }).click();
  await expect(region.getByRole('button', { name: 'Lead one' })).toBeVisible();
});

test('records an explicit decision and removes a reviewed lead from the open queue', async ({ page }) => {
  let closed = false;
  const writes: unknown[] = [];
  await page.route('**/api/leads/opportunities/decisions', async (route) => {
    writes.push(route.request().postDataJSON());
    closed = true;
    await route.fulfill({ json: { id: 'decision', revision: 1 } });
  });
  await page.route('**/api/leads/opportunities?**', (route) => route.fulfill({ json: {
    page: 0, total: closed ? 0 : 1, decision_warning: null, linked_account_assets_limited: false,
    items: closed ? [] : [{ lead_id: 'synthetic', lead_name: 'Synthetic lead', can_edit_decisions: true, linked_account: false,
      priority: { category: 'recorded_exposure', reason: 'Recorded assets to review', renewal_date: null },
      suggestions: [{ type: 'personal_auto', title: 'Review auto coverage', evidence: 'One vehicle is recorded.',
        next_step: 'Confirm existing coverage.', evidence_key: 'a'.repeat(64), decision: null, decision_revision: null }] }],
  } }));
  await page.goto('/browser-tests/lead-opportunities-harness.html');
  const region = page.getByRole('region', { name: 'Lead opportunities' });
  await region.getByRole('button', { name: 'Record decision: Review auto coverage' }).click();
  await region.getByLabel('Decision').selectOption('outside_coverage');
  await region.getByLabel('Notes').fill('Already insured elsewhere');
  await region.getByRole('button', { name: 'Save decision' }).click();
  await expect(region.getByText('No recorded coverage opportunities on this page.')).toBeVisible();
  expect(writes).toMatchObject([{ lead_id: 'synthetic', suggestion_type: 'personal_auto',
    disposition: 'outside_coverage', notes: 'Already insured elsewhere', revision: null }]);
});

test('keeps the decision draft visible when a concurrent review is rejected', async ({ page }) => {
  await page.route('**/api/leads/opportunities/decisions', (route) => route.fulfill({
    status: 409, json: { message: 'This opportunity changed. Refresh before saving.' },
  }));
  await page.route('**/api/leads/opportunities?**', (route) => route.fulfill({ json: {
    page: 0, total: 1, decision_warning: null, linked_account_assets_limited: false,
    items: [{ lead_id: 'synthetic', lead_name: 'Synthetic lead', can_edit_decisions: true, linked_account: false,
      priority: { category: 'coverage_review', reason: 'Coverage review', renewal_date: null },
      suggestions: [{ type: 'requested_coverage', title: 'Review requested coverage', evidence: 'Recorded interest: Home.',
        next_step: 'Confirm needs.', evidence_key: 'a'.repeat(64), decision: null, decision_revision: null }] }],
  } }));
  await page.goto('/browser-tests/lead-opportunities-harness.html');
  const region = page.getByRole('region', { name: 'Lead opportunities' });
  await region.getByRole('button', { name: 'Record decision: Review requested coverage' }).click();
  await region.getByLabel('Decision').selectOption('follow_up');
  await region.getByLabel('Notes').fill('Call after reviewing details');
  await region.getByRole('button', { name: 'Save decision' }).click();
  await expect(region.getByRole('alert')).toHaveText('This opportunity changed. Refresh before saving.');
  await expect(region.getByLabel('Decision')).toHaveValue('follow_up');
  await expect(region.getByLabel('Notes')).toHaveValue('Call after reviewing details');
});
