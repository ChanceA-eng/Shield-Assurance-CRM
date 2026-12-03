import { expect, ownerTest as test } from './workspace-fixtures';

const routeAuditApiFixtures: Record<string, unknown> = {
  'GET /api/assets/list': { assets: [] },
  'GET /api/certificates': [],
  'GET /api/claims': [],
  'GET /api/communication/inbox': { conversations: [], total: 0 },
  'GET /api/intelligence/opportunities': { items: [], has_more: false },
  'GET /api/questionnaires': [],
  'GET /api/social-marketing/drafts': { posts: [], total: 0, can_review: false },
  'GET /api/endorsements': [],
  'POST /api/intelligence/business-search': { run_id: 'static-route-audit', businesses: [], next_page: null, coverage: [] },
  'GET /api/import': [],
  'GET /api/instantly/campaigns': { campaigns: [] },
  'GET /api/reports': {
    metrics: { mtd_written_premium: 0, ytd_written_premium: 0, active_clients: 0, active_policies: 0, open_claims: 0, open_endorsements: 0 },
    premiumTrend: [], carrierMix: [], carrierOptions: [], claimsStatus: [], leadPipeline: [], reportCards: [],
    drilldowns: { policies: [], claims: [], endorsements: [], leads: [] },
  },
  'GET /api/carrier-appetite': { documents: [], can_manage: false, has_more: false, overlapping_sources: [] },
  'GET /api/rashi/sheets': [],
  'GET /api/rashi/documents': [],
  'GET /api/rashi/stats': { documents: 0, readyDocuments: 0, totalInsights: 0 },
  'GET /api/policy-knowledge': { candidates: [], can_review: false, has_more: false },
  'GET /api/learning/courses/list': { courses: [] },
  'GET /api/learning/progress/get': { progress: [] },
};

const routeGroups = [
  ['/', '/account', '/accounting', '/billing', '/carriers', '/certificates', '/claims', '/commissions'],
  ['/commissions/reports', '/commissions/rules', '/commissions/statements', '/commissions/team',
    '/communication', '/communication/social', '/endorsements', '/events'],
  ['/leads', '/leads/finder', '/leads/import', '/leads/opportunities', '/marketplace',
    '/outreach', '/outreach/campaigns', '/policies'],
  ['/policies/acord', '/policies/rewrites', '/policies/transactions', '/questionnaires',
    '/renewals', '/reports', '/reports/favorites', '/reports/scheduled'],
  ['/reports/shared', '/rashi', '/rashi/carrier-appetite', '/rashi/knowledge', '/rashi/policy-review',
    '/scheduler', '/security', '/settings'],
  ['/support', '/tasks', '/templates', '/workday', '/learning', '/login'],
] as const;

const viewports = [
  { width: 1440, height: 900 },
  { width: 320, height: 844 },
] as const;

for (const [index, routes] of routeGroups.entries()) {
  test(`static CRM routes ${index + 1} render accessibly at desktop and 320px`, async ({ page }) => {
    test.setTimeout(180_000);
    const pageErrors: string[] = [];
    let activeRoute = 'before route navigation';
    page.on('pageerror', (error) => pageErrors.push(`${activeRoute}: ${error.stack?.trim() || `${error.name}: ${error.message}`}`));
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const key = `${request.method()} ${new URL(request.url()).pathname}`;
      if (!Object.prototype.hasOwnProperty.call(routeAuditApiFixtures, key)) {
        await route.fallback();
        return;
      }
      await route.fulfill({ json: routeAuditApiFixtures[key] });
    });

    for (const route of routes) {
      for (const viewport of viewports) {
        activeRoute = `${route} at ${viewport.width}px`;
        await page.setViewportSize(viewport);
        const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
        expect(response?.status(), `${route} should load at ${viewport.width}px`).toBe(200);
        if (route === '/login') {
          await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
        } else {
          await expect(page.getByRole('main'), `${route} should have one main landmark`).toHaveCount(1);
        }
        if (route === '/questionnaires') {
          await expect(page).toHaveURL(/\/leads\?intake=1$/);
          await expect(page.getByRole('dialog', { name: 'Intake requests', exact: true })).toBeVisible();
        } else {
          await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          `${route} should not overflow at ${viewport.width}px`,
        ).toBe(true);
        expect(await page.getByRole('button', { name: '', exact: true }).count(), `${route} unnamed buttons`).toBe(0);
        expect(await page.getByRole('link', { name: '', exact: true }).count(), `${route} unnamed links`).toBe(0);
        await page.keyboard.press('Tab');
        await expect(page.locator(':focus'), `${route} first keyboard stop should have an accessible name`)
          .toHaveAccessibleName(/\S+/);
      }
    }

    expect(pageErrors, `Group ${index + 1} should not raise client errors`).toEqual([]);
  });
}
