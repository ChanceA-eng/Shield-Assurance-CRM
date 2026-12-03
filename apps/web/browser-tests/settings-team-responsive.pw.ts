import { expect, managerTest } from './workspace-fixtures';

managerTest('team manager settings and invitation fit a narrow mobile viewport', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/settings?tab=team');
  await page.addStyleTag({ content: 'nextjs-portal { display: none; }' });
  await expect(page.getByRole('heading', { name: 'Team access', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('team-manager-roster-mobile-320.png') });

  await page.getByRole('button', { name: 'Add member', exact: true }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add team member', exact: true });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const review = dialog.getByRole('button', { name: 'Review access', exact: true });
  await expect(review).toBeVisible();
  expect(await dialog.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await review.scrollIntoViewIfNeeded();
  await expect(review).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('team-manager-invite-mobile-320.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
