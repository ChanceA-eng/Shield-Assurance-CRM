import { test, expect } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_EMAIL_DESIGN, documentFromText, type EmailRow } from '@crm/shared';
import EmailDesignPreview from '../src/components/crm/EmailDesignPreview';
import ConversationMessage from '../src/components/crm/ConversationMessage';

test('signature preview centers social marks and opens links outside the sandbox', async ({ page, context }) => {
  const rows: EmailRow[] = [{ id: 'row', background: '#ffffff', widths: [42, 58], columns: [[{
    id: 'logo', type: 'image', color: '#000000', background: '#ffffff', padding: 0, width: 100,
    border: 0, radius: 0, align: 'left', url: 'https://example.invalid/logo.png', alt: 'Logo',
  }], [{
    id: 'social', type: 'social', color: '#000000', background: '#ffffff', padding: 0,
    border: 0, radius: 0, align: 'left', links: [{ network: 'linkedin', href: 'https://example.invalid/profile' }],
  }]] }];
  const html = renderToStaticMarkup(createElement(EmailDesignPreview, {
    body: '', design: { ...DEFAULT_EMAIL_DESIGN, rows }, signatureOnly: true,
  }));
  await context.route('https://example.invalid/**', (route) => route.fulfill(route.request().url().endsWith('.png')
    ? { contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL1WQAAAABJRU5ErkJggg==', 'base64') }
    : { contentType: 'text/html', body: 'Link opened' }));
  await page.goto('https://example.invalid/preview');
  await page.setContent(html);
  const iframe = page.locator('iframe[title="Email design preview"]');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  const link = page.frameLocator('iframe[title="Email design preview"]').getByRole('link', { name: 'in' });
  await expect(link).toHaveCSS('line-height', '28px');
  const logo = page.frameLocator('iframe[title="Email design preview"]').getByRole('img', { name: 'Logo' });
  expect((await logo.boundingBox())!.width).toBeLessThanOrEqual(168);
  const popupPromise = page.waitForEvent('popup');
  await link.click();
  const popup = await popupPromise;
  await expect(popup.getByText('Link opened')).toBeVisible();
  await popup.close();
});

test('sent conversation exposes its saved signature without changing the message', async ({ page, context }) => {
  const rows: EmailRow[] = [{ id: 'sig', background: '#ffffff', columns: [[{
    id: 'name', type: 'body', color: '#000000', background: '#ffffff', padding: 0,
    border: 0, radius: 0, align: 'left',
  }]] }];
  const html = renderToStaticMarkup(createElement(ConversationMessage, {
    outbound: true, channel: 'email', body: 'Hello\n\n-- \nAgent',
    metadata: { email_formatting: { signatureRows: rows, signatureDocument: documentFromText('Agent') } },
  }));
  await context.route('https://example.invalid/**', (route) => route.fulfill({ contentType: 'text/html', body: 'OK' }));
  await page.goto('https://example.invalid/history');
  await page.setContent(html);
  await page.getByText('View sent signature').click();
  await expect(page.frameLocator('iframe[title="Email design preview"]').getByText('Agent')).toBeVisible();
});
