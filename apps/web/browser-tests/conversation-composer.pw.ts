import { expect, test } from '@playwright/test';

test('minimized composer preserves draft and keeps latest history visible across resizes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/browser-tests/conversation-composer-harness.html');
  const history = page.locator('[data-conversation-history]');
  const body = page.getByLabel('Message body', { exact: true });
  await expect(body).toBeHidden();
  await expect(page.getByRole('button', { name: 'Expand', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => history.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(4);
  const collapsedHeight = (await history.boundingBox())!.height;
  await page.getByRole('button', { name: 'Expand', exact: true }).click();
  await expect(body).toHaveValue('Keep this draft');
  expect((await body.boundingBox())!.height).toBeGreaterThanOrEqual(112);
  await expect.poll(() => history.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(4);
  expect((await history.boundingBox())!.height).toBeLessThan(collapsedHeight - 150);
  await body.fill('My retained draft');
  await page.getByRole('button', { name: 'Minimize', exact: true }).click();
  await page.getByRole('button', { name: 'Expand', exact: true }).click();
  await expect(body).toHaveValue('My retained draft');
  await page.setViewportSize({ width: 390, height: 600 });
  await expect.poll(() => history.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(4);
  await history.evaluate((node) => { node.scrollTop = 0; });
  await expect.poll(() => history.evaluate((node) => node.scrollTop)).toBe(0);
  await page.getByRole('button', { name: 'Minimize', exact: true }).click();
  await expect.poll(() => history.evaluate((node) => node.scrollTop)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
