import { managerTest as test, expect } from './workspace-fixtures';

test('dashboard KPI text meets contrast requirements against its card colors', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const labels = ['Total Written Premium', 'Active Leads', 'Renewals (30 Days)', 'Open Claims'];
  for (const label of labels) {
    const text = page.getByText(label, { exact: true });
    await expect(text).toBeVisible();
    const ratio = await text.evaluate((node) => {
      const luminance = (color: string): number => {
        const values = color.match(/\d+/g)?.slice(0, 3).map((value) => Number(value) / 255);
        if (!values || values.length !== 3) throw new Error('Unexpected computed color');
        return values.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
          .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
      };
      const foreground = luminance(getComputedStyle(node).color);
      const background = luminance(getComputedStyle(node.parentElement!).backgroundColor);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    expect(ratio, `${label} contrast`).toBeGreaterThanOrEqual(4.5);
  }
});

test('premium and animated task charts are compact side-by-side, truthful and responsive', async ({ page, data }) => {
  await page.route('**/api/dashboard**', (route) => {
    const section = new URL(route.request().url()).searchParams.get('section');
    return route.fulfill({ json: section === 'tasks' ? { tasks: { on_time: 8, overdue: 3, open: 5, completed: 10, unclassified: 1 } }
      : section === 'renewals' ? { renewals: [] } : {
        leads: { active: 1, conversion: 0.5, scope: 'agency' },
        policies: { total_written_premium: 1000, renewals_30_days: 0, open_claims: 0,
          written_premium_series: Array.from({ length: 12 }, (_, i) => ({ month: `Month ${i + 1}`, premium: 100 + i })) },
      } });
  });
  await page.goto('/');
  const charts = page.locator('[data-dashboard-charts]');
  await expect(charts.getByRole('img', { name: 'Task timing: 8 completed on time, 3 overdue or completed late, 5 open and not overdue; 1 task excluded because timing data is missing or invalid', exact: true })).toBeVisible();
  await expect(charts.getByText('Completed: 10', { exact: true })).toBeVisible();
  await expect(charts.getByText('Completed on time: 8', { exact: true })).toBeVisible();
  await expect(charts.getByText('Open / not overdue: 5', { exact: true })).toBeVisible();
  await expect(charts.getByText('Overdue / completed late: 3', { exact: true })).toBeVisible();
  await expect(charts.getByText('Data quality: 1 task needs timing data', { exact: true })).toBeVisible();
  await expect(charts.locator('.recharts-area')).toHaveCount(1);
  await expect.poll(() => charts.locator('.recharts-pie-sector path[fill="#4dbd74"]').count()).toBe(1);
  await expect(charts.locator('.recharts-pie-sector path[fill="#f86c6b"]')).toHaveCount(1);
  const panels = charts.locator(':scope > div');
  const premium = (await panels.nth(0).boundingBox())!, tasks = (await panels.nth(1).boundingBox())!;
  expect(tasks.x).toBeGreaterThan(premium.x + premium.width - 1);
  expect(Math.abs(premium.y - tasks.y)).toBeLessThan(2);
  expect((await charts.locator('.recharts-responsive-container').first().boundingBox())!.height).toBe(208);
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await panels.nth(1).boundingBox())!.y).toBeGreaterThan((await panels.nth(0).boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(data.unexpected).toEqual([]);
});

test('task chart distinguishes an empty dataset from failure and supports retry', async ({ page }) => {
  let failure = true;
  await page.route('**/api/dashboard**', (route) => {
    const section = new URL(route.request().url()).searchParams.get('section');
    return route.fulfill(section === 'tasks' && failure
      ? { status: 503, json: { message: 'Task metrics temporarily unavailable.' } }
      : { json: section === 'tasks' ? { tasks: { on_time: 0, overdue: 0, open: 0, completed: 0, unclassified: 0 } }
        : section === 'renewals' ? { renewals: [] }
          : { leads: { active: 0, conversion: 0, scope: 'agency' },
            policies: { total_written_premium: 0, written_premium_series: [], renewals_30_days: 0, open_claims: 0 } } });
  });
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'Task metrics temporarily unavailable.' })).toBeVisible();
  await expect(page.getByText('No tasks yet.', { exact: true })).toHaveCount(0);
  failure = false;
  await page.getByRole('button', { name: 'Retry task chart', exact: true }).click();
  await expect(page.getByText('No tasks yet.', { exact: true })).toBeVisible();
});

test('upcoming renewals keep table headings visible while live data is loading', async ({ page }) => {
  let releaseRenewals: (() => void) | undefined;
  const renewalGate = new Promise<void>((resolve) => { releaseRenewals = resolve; });
  await page.route('**/api/dashboard**', async (route) => {
    const section = new URL(route.request().url()).searchParams.get('section');
    if (section === 'renewals') {
      await renewalGate;
      return route.fulfill({ json: { renewals: [] } });
    }
    return route.fulfill({ json: section === 'tasks' ? { tasks: { on_time: 0, overdue: 0, open: 0, completed: 0, unclassified: 0 } }
      : { leads: { active: 0, conversion: 0, scope: 'agency' },
        policies: { total_written_premium: 0, written_premium_series: [], renewals_30_days: 0, open_claims: 0 } } });
  });
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Upcoming Renewals (30 Days)' })).toBeVisible();
    const table = page.locator('table[aria-busy="true"]');
    await expect(table.getByRole('columnheader', { name: 'Insured' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Premium' })).toBeVisible();
    await expect(table.getByRole('status')).toContainText('Loading renewals');
  } finally {
    releaseRenewals?.();
  }
  await expect(page.getByText('No renewals due in the next 30 days.', { exact: true })).toBeVisible();
});
