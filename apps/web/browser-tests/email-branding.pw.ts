import { test, expect } from '@playwright/test';
import { DEFAULT_EMAIL_DESIGN } from '@crm/shared';

test('edits and removes the agency email banner', async ({ page }) => {
  let design = { ...DEFAULT_EMAIL_DESIGN, brand_name: 'Taylor Agent', image_url: 'https://example.invalid/banner.jpg',
    image_alt: 'Taylor banner', image_link_url: 'https://example.invalid' };
  await page.route('**/api/settings/email-branding', async (route) => {
    const body = route.request().method() === 'GET' ? null : route.request().postDataJSON() as { design: typeof design | null };
    if (body) {
      design = { ...(body.design ?? DEFAULT_EMAIL_DESIGN), brand_name: body.design?.brand_name ?? 'Taylor Agent',
        image_url: body.design?.image_url ?? '', image_alt: body.design?.image_alt ?? '', image_link_url: body.design?.image_link_url ?? '' };
      return route.fulfill({ json: { design: body.design, message: body.design ? 'Agency email banner saved.' : 'Agency email banner removed.' } });
    }
    return route.fulfill({ json: { design } });
  });
  await page.route('**/api/account/signature-settings?source=fields', (route) => route.fulfill({
    json: { fields: { agent_name: 'Taylor Agent', agent_role: 'Advisor', agent_email: 'taylor@example.invalid',
      agent_phone: '520-555-0100', agency_name: 'Shield Assurance' } },
  }));
  await page.goto('/browser-tests/email-branding-harness.html');
  await expect(page.getByLabel('Brand name')).toHaveValue('Taylor Agent');
  await page.getByLabel('Banner description').fill('Taylor Insurance banner');
  await page.getByRole('button', { name: 'Save email banner' }).click();
  await expect(page.getByRole('status')).toHaveText('Agency email banner saved.');
  expect(design.image_alt).toBe('Taylor Insurance banner');
  await page.getByRole('button', { name: 'Remove banner' }).click();
  await expect(page.getByRole('status')).toHaveText('Agency email banner removed.');
  await expect(page.getByRole('button', { name: 'Save email banner' })).toBeDisabled();
});
