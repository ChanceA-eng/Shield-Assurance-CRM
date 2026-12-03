import { expect, test } from './workspace-fixtures';

const lessonCounts = [3, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4] as const;
const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 320, height: 844 },
] as const;

function moduleRoutes(moduleNumber: number, lessonCount: number): string[] {
  const routes = [
    `/learning/module/${moduleNumber}`,
    `/learning/module/${moduleNumber}/assessment`,
    `/learning/module/${moduleNumber}/complete`,
  ];
  if (moduleNumber === 1) routes.push('/learning/module/1/completion', '/learning/module/1/knowledge-check');
  for (let lessonNumber = 1; lessonNumber <= lessonCount; lessonNumber += 1) {
    routes.push(`/learning/module/${moduleNumber}/lesson/${lessonNumber}`);
  }
  return routes;
}

for (const [index, lessonCount] of lessonCounts.entries()) {
  const moduleNumber = index + 1;
  test(`static Learning module ${moduleNumber} routes render accessibly at desktop and 320px`, async ({ page }) => {
    test.setTimeout(120_000);
    const pageErrors: string[] = [];
    let activeRoute = 'before route navigation';
    page.on('pageerror', (error) => pageErrors.push(`${activeRoute}: ${error.message}`));
    await page.route('**/api/learning/static-assessments/**', (route) => route.fulfill({ json: { attempts: [] } }));

    for (const route of moduleRoutes(moduleNumber, lessonCount)) {
      for (const viewport of viewports) {
        activeRoute = `${route} at ${viewport.width}px`;
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
        expect(response?.status(), `${route} should load at ${viewport.width}px`).toBe(200);
        await expect(page.getByRole('main')).toHaveCount(1);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          `${route} should not overflow at ${viewport.width}px`,
        ).toBe(true);
        expect(await page.getByRole('button', { name: '', exact: true }).count(), `${route} unnamed buttons`).toBe(0);
        expect(await page.getByRole('link', { name: '', exact: true }).count(), `${route} unnamed links`).toBe(0);
      }
    }

    expect(pageErrors, `Module ${moduleNumber} should not raise client errors`).toEqual([]);
  });
}
