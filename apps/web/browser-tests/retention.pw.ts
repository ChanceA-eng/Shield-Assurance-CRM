import { test, expect, type Route } from '@playwright/test';

const settings = { premium_percent: 10, premium_dollars: null, revision: 1 };
const summary = { renewing_policies: 42, renewing_clients: 30, sales_clients_without_renewal: 8,
  high_premium_clients: 5, overdue_policies: null };
function fulfillRenewals(route: Route, payload: object) {
  return route.fulfill({ json: new URL(route.request().url()).searchParams.has('summary') ? { summary } : payload });
}
const renewal = {
  account_id: 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5', account_name: 'Synthetic account',
  active_policies: 1, renewal_on: '2026-07-01',
  renewals: [{ policy: { id: 'policy-1', client_id: 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5',
    insured_name: 'Synthetic account', policy_number: 'P1', carrier: 'Example carrier', line_of_business: 'Home',
    premium: 1000, status: 'active', effective_date: '2025-07-01', expiration_date: '2026-07-01',
    renewal_date: '2026-07-01', prior_policy_id: null }, renewal_on: '2026-07-01', days_remaining: 10,
    review: null, offer: null, next_policies: [{ id: 'next', policy_number: 'P2', carrier: 'Example carrier' }], comparison: { current: 1000, renewal: 1100, change: 100, percent: 10,
      source: 'issued', next_policy_id: 'next', next_effective_date: '2026-07-01', next_expiration_date: '2027-07-01' },
    premium_risk: 'high', risk_reasons: ['Premium increase meets the 10% threshold'], signals: ['Renewal follow-up overdue'] }],
  suggestions: [{ type: 'home_auto', title: 'Review auto bundling',
    evidence: 'A current home policy is recorded; no current personal auto policy is recorded in the CRM.',
    question: 'Review existing coverage.' }],
};

test('shows renewal premiums and opens evidence and suggestions on mobile', async ({ page }) => {
  await page.route('**/api/retention/renewals**', (route) => fulfillRenewals(route, {
    page: 0, total: 1, items: [renewal], settings, can_edit_settings: false, can_edit_offers: false,
    setup_warning: null, review_warning: null,
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/browser-tests/retention-harness.html');
  const cards = page.getByLabel('Retention summary');
  await expect(cards.locator('.crm-stat')).toHaveCount(4);
  await expect(cards.locator('.crm-stat-primary')).toHaveCount(1);
  await expect(cards.getByText('Sales opportunity', { exact: true })).toBeVisible();
  await expect(cards.getByText('42', { exact: true })).toBeVisible();
  await expect(cards.getByText('8', { exact: true })).toBeVisible();
  await expect(cards.getByText('Unavailable')).toBeVisible();
  const filters = page.getByRole('complementary', { name: 'Retention filters' });
  await expect(filters.getByRole('button', { name: 'Filters' })).toHaveAttribute('aria-expanded', 'false');
  await expect(filters.getByRole('button', { name: 'Past due' })).toBeHidden();
  await filters.getByRole('button', { name: 'Filters' }).click();
  await expect(filters.getByRole('button', { name: 'Past due' })).toBeVisible();
  await filters.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByText('$1,000.00')).toBeVisible();
  await expect(page.getByText('$1,100.00')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Retention renewals' }).getByText('Renewal follow-up overdue')).toBeVisible();
  await page.getByRole('button', { name: 'Synthetic account' }).click();
  const popup = page.getByRole('dialog');
  await expect(popup.getByText('Premium increase meets the 10% threshold')).toBeVisible();
  await expect(popup.getByText('Review auto bundling')).toBeVisible();
  await expect(popup.getByRole('link', { name: 'Open account' })).toHaveAttribute('href', `/clients/${renewal.account_id}`);
  await popup.getByRole('button', { name: 'Close client details' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('search dialog presents results and retains keyboard dismissal on mobile', async ({ page }) => {
  await page.route('**/api/retention/renewals**', (route) => fulfillRenewals(route, {
    page: 0, total: 0, items: [], settings, can_edit_settings: false, can_edit_offers: false,
    setup_warning: null, review_warning: null,
  }));
  await page.route('**/api/search?**', (route) => route.fulfill({ json: { results: [
    { id: 'one', kind: 'client', title: 'Example Client', detail: 'Personal account', href: '/clients/one', occurredAt: null },
    { id: 'two', kind: 'policy', title: 'Example Policy', detail: 'Home', href: '/policies/two', occurredAt: null },
  ] } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/browser-tests/retention-harness.html');
  const trigger = page.getByRole('button', { name: 'Search CRM' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Search the CRM' });
  const search = dialog.getByLabel('Search clients, leads, policies, claims, tasks, and documents');
  await expect(search).toBeFocused();
  await expect(dialog.getByText('Search respects your record access.', { exact: false })).toHaveCount(0);
  await search.fill('Example');
  await expect(dialog.getByRole('link', { name: /Example Client/ })).toHaveAttribute('href', '/clients/one');
  await expect(dialog.getByRole('link', { name: /Example Policy/ })).toContainText('Policy');
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await search.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('retention filters continue to search without changing summary counts', async ({ page }) => {
  const requests: URL[] = [];
  await page.route('**/api/retention/renewals**', (route) => {
    requests.push(new URL(route.request().url()));
    return fulfillRenewals(route, { page: 0, total: 0, items: [], settings, can_edit_settings: false,
      can_edit_offers: false, setup_warning: null, review_warning: null });
  });
  await page.goto('/browser-tests/retention-harness.html');
  await page.getByLabel('Search clients', { exact: true }).fill('Example');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect.poll(() => requests.some((url) => url.searchParams.get('q') === 'Example')).toBe(true);
  await page.getByLabel('Premium risk').selectOption('high');
  await expect.poll(() => requests.some((url) => url.searchParams.get('risk') === 'high'
    && url.searchParams.get('q') === 'Example')).toBe(true);
  await expect(page.getByLabel('Retention summary').getByText('42', { exact: true })).toBeVisible();
});

test('keeps retention views in the filter panel and settings visible only to admins', async ({ page }) => {
  let admin = false;
  const views: string[] = [];
  await page.route('**/api/retention/renewals**', (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has('summary')) views.push(url.searchParams.get('view') ?? '');
    return fulfillRenewals(route, { page: 0, total: 0, items: [], settings, can_edit_settings: admin,
      can_edit_offers: false, setup_warning: null, review_warning: null });
  });
  await page.route('**/api/retention?**', (route) => route.fulfill({ json: { page: 0, total: 0, items: [] } }));
  await page.goto('/browser-tests/retention-harness.html');
  const filters = page.getByRole('complementary', { name: 'Retention filters' });
  await expect(filters.getByRole('button', { name: 'Renewals · 90 days' })).toHaveAttribute('aria-pressed', 'true');
  await filters.getByRole('button', { name: 'Past due' }).click();
  await expect.poll(() => views.includes('overdue')).toBe(true);
  await filters.getByRole('button', { name: 'Sales opportunities' }).click();
  await expect(filters.getByRole('button', { name: 'Sales opportunities' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Premium risk settings')).toHaveCount(0);
  admin = true;
  await filters.getByRole('button', { name: 'Renewals · 90 days' }).click();
  await expect(page.getByText('Premium risk settings')).toBeVisible();
});

test('shows single-policy reviews and opens their recorded evidence', async ({ page }) => {
  await page.route('**/api/retention/renewals**', (route) => fulfillRenewals(route, {
    page: 0, total: 0, items: [], settings, can_edit_settings: false, can_edit_offers: false,
    setup_warning: null, review_warning: null,
  }));
  await page.route('**/api/retention?**', (route) => route.fulfill({ json: {
    page: 0, total: 1, items: [{ account_id: renewal.account_id, account_name: 'Synthetic account',
      assigned_to: null, recorded_policy_count: 1, recorded_assets: { vehicles: 2, properties: 0, equipment: 0, drivers: 0 },
      priority: { category: 'recorded_exposure', reason: 'Recorded assets to review', renewal_date: null },
      suggestions: [{ type: 'single_policy_review',
        title: 'Review additional coverage', evidence: 'One policy is recorded in the CRM (Auto). Verify its status.',
        question: 'Ask about other vehicles, home ownership or renting, business activities and existing insurance.',
        evidence_key: 'a'.repeat(64), decision: null, decision_revision: null }] }],
  } }));
  await page.goto('/browser-tests/retention-harness.html');
  await page.getByRole('button', { name: 'Sales opportunities', exact: true }).click();
  const table = page.getByRole('region', { name: 'Sales opportunities' });
  await expect(table.getByText('1', { exact: true })).toBeVisible();
  await expect(table.getByText('Review additional coverage')).toBeVisible();
  await expect(table.getByText('Recorded assets to review')).toBeVisible();
  await table.getByRole('button', { name: 'Synthetic account' }).click();
  const popup = page.getByRole('dialog');
  await expect(popup.getByText('One policy is recorded in the CRM (Auto). Verify its status.')).toBeVisible();
  await expect(popup.getByText(/Ask about other vehicles/)).toBeVisible();
  await expect(popup.getByText('Recorded assets: 2 vehicles')).toBeVisible();
});

test('distinguishes an unrecorded renewal from a recorded but incomparable term', async ({ page }) => {
  const missing = { ...renewal, renewals: [{ ...renewal.renewals[0], comparison: null, next_policies: [] }] };
  const incomparable = { ...missing, account_id: 'other', account_name: 'Other account',
    renewals: [{ ...missing.renewals[0], next_policies: [{ id: 'next', policy_number: 'P2', carrier: 'Example carrier' }] }] };
  await page.route('**/api/retention/renewals**', (route) => fulfillRenewals(route, {
    page: 0, total: 2, items: [missing, incomparable], settings, can_edit_settings: false, can_edit_offers: false,
    setup_warning: null, review_warning: null,
  }));
  await page.goto('/browser-tests/retention-harness.html');
  const table = page.getByRole('region', { name: 'Retention renewals' });
  await expect(table.getByRole('row', { name: /Synthetic account/ }).getByText('Not recorded')).toBeVisible();
  await expect(table.getByRole('row', { name: /Other account/ }).getByText('Not comparable')).toHaveCount(2);
});

test('reports failed requests and supports retry', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/retention/renewals**', (route) => {
    if (new URL(route.request().url()).searchParams.has('summary')) return fulfillRenewals(route, {});
    attempts++;
    return attempts === 1 ? route.fulfill({ status: 503, json: { message: 'Temporarily unavailable.' } })
      : route.fulfill({ json: { page: 0, total: 0, items: [], settings, can_edit_settings: false,
        can_edit_offers: false, setup_warning: null, review_warning: null } });
  });
  await page.goto('/browser-tests/retention-harness.html');
  await expect(page.getByRole('alert')).toContainText('Temporarily unavailable.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No renewals found in the next 90 days.')).toBeVisible();
});

test('reports summary failures without hiding the renewal list', async ({ page }) => {
  await page.route('**/api/retention/renewals**', (route) =>
    new URL(route.request().url()).searchParams.has('summary')
      ? route.fulfill({ status: 503, json: { message: 'Summary temporarily unavailable.' } })
      : fulfillRenewals(route, { page: 0, total: 1, items: [renewal], settings, can_edit_settings: false,
        can_edit_offers: false, setup_warning: null, review_warning: null }));
  await page.goto('/browser-tests/retention-harness.html');
  await expect(page.getByRole('alert')).toContainText('Summary temporarily unavailable.');
  await expect(page.getByRole('button', { name: 'Synthetic account' })).toBeVisible();
});

test('preserves a review draft and saves a documented follow-up', async ({ page }) => {
  const saves: unknown[] = [];
  await page.route('**/api/retention/renewals**', (route) => fulfillRenewals(route, {
    page: 0, total: 1, items: [renewal], settings, can_edit_settings: false, can_edit_offers: true,
    can_assign_review: false, can_edit_decisions: false, setup_warning: null, review_warning: null, decision_warning: null,
  }));
  await page.route('**/api/renewals/reviews', (route) => {
    saves.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { id: 'review', version: 1 } });
  });
  await page.goto('/browser-tests/retention-harness.html');
  await page.getByRole('button', { name: 'Synthetic account' }).click();
  await page.getByRole('button', { name: 'Start review' }).click();
  await page.getByLabel('Notes and outcome reason').fill('Contact carrier for renewal offer');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Close client details' }).click();
  await expect(page.getByLabel('Notes and outcome reason')).toHaveValue('Contact carrier for renewal offer');
  await page.getByLabel('Follow-up date').fill('2026-07-04');
  await page.getByRole('button', { name: 'Save review' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(saves).toMatchObject([{ policy_id: 'policy-1', notes: 'Contact carrier for renewal offer', follow_up_date: '2026-07-04' }]);
});

test('records an opportunity disposition without contacting a client', async ({ page }) => {
  const saves: unknown[] = [];
  await page.route('**/api/retention/renewals**', (route) => fulfillRenewals(route, {
    page: 0, total: 1, items: [renewal], settings, can_edit_settings: false, can_edit_offers: false,
    can_edit_decisions: true, can_assign_review: false, setup_warning: null, review_warning: null, decision_warning: null,
  }));
  await page.route('**/api/retention/decisions', (route) => {
    saves.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: 'decision', revision: 1 } });
  });
  await page.goto('/browser-tests/retention-harness.html');
  await page.getByRole('button', { name: 'Synthetic account' }).click();
  await page.getByRole('button', { name: 'Update opportunity' }).click();
  await page.getByLabel('Decision').selectOption('outside_coverage');
  await page.getByLabel('Notes (optional)').fill('Coverage confirmed elsewhere');
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(saves).toMatchObject([{ suggestion_type: 'home_auto', disposition: 'outside_coverage', notes: 'Coverage confirmed elsewhere' }]);
});

test('compares confirmed details without treating missing coverage as a removal', async ({ page }) => {
  await page.route('**/api/retention/renewals**', (route) => fulfillRenewals(route, {
    page: 0, total: 1, items: [renewal], settings, can_edit_settings: false, can_edit_offers: false,
    can_edit_decisions: false, setup_warning: null, review_warning: null, decision_warning: null,
  }));
  await page.route('**/api/retention/comparison**', (route) => route.fulfill({ json: {
    current: { limits: 'Liability $100,000', deductibles: '$500', reference: 'Confirmed term', confirmed_on: '2025-07-01' },
    next: { limits: 'Liability $150,000', deductibles: null, reference: 'Carrier', confirmed_on: '2026-07-01' },
  } }));
  await page.goto('/browser-tests/retention-harness.html');
  await page.getByRole('button', { name: 'Synthetic account' }).click();
  await page.getByText('Compare coverage details').click();
  await expect(page.getByText('Recorded coverage details differ; review the terms.')).toBeVisible();
  await expect(page.getByText('Missing details do not establish that coverage was removed.', { exact: false })).toBeVisible();
});
