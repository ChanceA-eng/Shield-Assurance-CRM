import { expect, ownerTest, test } from './workspace-fixtures';

ownerTest('agency outreach send window saves and reloads the configured time zone', async ({ page, data, settingsOwner }) => {
  void settingsOwner;
  await page.goto('/settings?tab=automation&section=sequences');
  await expect(page.getByLabel('Agency time zone', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Agency time zone', { exact: true })).toHaveValue('America/Phoenix');

  await page.getByLabel('Agency time zone', { exact: true }).selectOption('America/New_York');
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Settings saved.');
  expect(data.outreachSettings.timezone).toBe('America/New_York');

  await page.reload();
  await expect(page.getByLabel('Agency time zone', { exact: true })).toHaveValue('America/New_York');
});

test('calendar uses agency-local labels and event times', async ({ page, data }) => {
  data.outreachSettings = { ...data.outreachSettings, timezone: 'America/New_York' };
  await page.goto('/scheduler');
  await expect(page.getByRole('heading', { name: 'Agency calendar', exact: true })).toBeVisible();
  await expect(page.getByText('America/New_York', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'New Event', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New Event', exact: true });
  await dialog.getByLabel('Event title').fill('Agency timezone appointment');
  await dialog.getByLabel('Time (America/New_York)').fill('09:15');
  await dialog.getByRole('button', { name: 'Save Event', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(data.events).toHaveLength(1);
  expect(data.events[0]).toMatchObject({ title: 'Agency timezone appointment', event_time: '09:15' });
});

ownerTest('calendar toolbar remains inside its card on narrow screens', async ({ settingsOwner, page }) => {
  void settingsOwner;
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/scheduler');
  const calendar = page.locator('.crm-team-calendar');
  const card = calendar.locator('..');
  await expect(card.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
  const bounds = await card.evaluate((node) => {
    const container = node.getBoundingClientRect();
    return Array.from(node.querySelectorAll('button')).map((button) => {
      const box = button.getBoundingClientRect();
      return { left: box.left - container.left, right: container.right - box.right };
    });
  });
  expect(bounds.length).toBeGreaterThan(0);
  expect(bounds.every((box) => box.left >= 0 && box.right >= 0)).toBe(true);
  await card.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(calendar.locator('.fc-timeGridWeek-view')).toBeVisible();
  const week = calendar.locator('.fc-view-harness');
  await expect.poll(() => week.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0);
  await week.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
  await expect.poll(() => week.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
});
