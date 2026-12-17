import { test, expect } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_EMAIL_DESIGN, type EmailRow } from '@crm/shared';
import EmailDesignPreview from '../src/components/crm/EmailDesignPreview';

test('signature preview centers social marks and opens links outside the sandbox', async ({ page, context }) => {
  const rows: EmailRow[] = [{ id: 'row', background: '#ffffff', columns: [[{
    id: 'social', type: 'social', color: '#000000', background: '#ffffff', padding: 0,
    border: 0, radius: 0, align: 'left', links: [{ network: 'linkedin', href: 'https://example.invalid/profile' }],
  }]] }];
  const html = renderToStaticMarkup(createElement(EmailDesignPreview, {
    body: '', design: { ...DEFAULT_EMAIL_DESIGN, rows }, signatureOnly: true,
  }));
  await context.route('https://example.invalid/**', (route) => route.fulfill({ contentType: 'text/html', body: 'Link opened' }));
  await page.goto('https://example.invalid/preview');
  await page.setContent(html);
  const iframe = page.locator('iframe[title="Email design preview"]');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  const link = page.frameLocator('iframe[title="Email design preview"]').getByRole('link', { name: 'in' });
  await expect(link).toHaveCSS('line-height', '28px');
  const popupPromise = page.waitForEvent('popup');
  await link.click();
  const popup = await popupPromise;
  await expect(popup.getByText('Link opened')).toBeVisible();
  await popup.close();
});
