import { test, expect } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_EMAIL_DESIGN, documentFromText, emailSignatureRowsHtml, type EmailRow } from '@crm/shared';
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

test('sent signature stacks narrow logo, icons and button and stays compact without max-width support', async ({ page }) => {
  const style = { color: '#000000', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' as const };
  const rows: EmailRow[] = [{ id: 'stack', background: '#ffffff', columns: [[
    { ...style, id: 'logo', type: 'image', url: 'https://example.invalid/logo.png', alt: 'Logo', width: 30 },
    { ...style, id: 'icons', type: 'social', width: 40, links: [{ network: 'linkedin', href: 'https://example.invalid/profile' }] },
    { ...style, id: 'button', type: 'button', width: 40, href: 'https://example.invalid/book', text: 'Book a call' },
  ]] }];
  await page.route('https://example.invalid/logo.png', (route) => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="blue"/></svg>' }));
  await page.setContent(`<div style="width:800px">${emailSignatureRowsHtml(rows, '')}</div>`);
  const logo = (await page.getByRole('img', { name: 'Logo' }).boundingBox())!;
  const icons = (await page.getByRole('link', { name: 'in', exact: true }).boundingBox())!;
  const button = (await page.getByRole('link', { name: 'Book a call' }).boundingBox())!;
  expect(icons.y).toBeGreaterThanOrEqual(logo.y + logo.height - 1);
  expect(button.y).toBeGreaterThanOrEqual(icons.y + icons.height - 1);
  expect(Math.abs(icons.x - logo.x)).toBeLessThan(2);
  expect(Math.abs(button.x - logo.x)).toBeLessThan(2);
  await page.locator('[style]').evaluateAll((elements) => {
    for (const element of elements) if (element instanceof HTMLElement) element.style.removeProperty('max-width');
  });
  expect((await page.locator('table').first().boundingBox())!.width).toBeLessThanOrEqual(400);
});

test('two-column signature keeps social icons and call button beside the logo footprint', async ({ page }) => {
  const style = { color: '#000000', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' as const };
  const rows: EmailRow[] = [
    { id: 'identity', background: '#ffffff', widths: [44, 56], columns: [[
      { ...style, id: 'logo', type: 'image', url: 'https://example.invalid/logo.png', alt: 'Logo', width: 100, height: 120, padLeft: 4 },
    ], [{ ...style, id: 'name', type: 'text', document: documentFromText('Insurance advisor') }]] },
    { id: 'contact', background: '#ffffff', widths: [41, 59], columns: [[
      { ...style, id: 'social', type: 'social', width: 98, height: 33, padLeft: 14, links: [{ network: 'linkedin', href: 'https://example.invalid/profile' }] },
    ], [{ ...style, id: 'call', type: 'button', width: 71, height: 46, href: 'https://example.invalid/book', text: 'Book a call' }]] },
  ];
  await page.route('https://example.invalid/logo.png', (route) => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="blue"/></svg>' }));
  await page.setContent(`<div style="width:800px">${emailSignatureRowsHtml(rows, '')}</div>`);
  await page.locator('[style]').evaluateAll((elements) => {
    for (const element of elements) if (element instanceof HTMLElement) element.style.removeProperty('max-width');
  });
  const logo = (await page.getByRole('img', { name: 'Logo' }).boundingBox())!;
  const social = (await page.getByRole('link', { name: 'in', exact: true }).boundingBox())!;
  const button = (await page.getByRole('link', { name: 'Book a call' }).boundingBox())!;
  expect(social.x - logo.x).toBeLessThan(20);
  expect(button.x - logo.x).toBeLessThanOrEqual(176);
  expect(button.x + button.width - logo.x).toBeLessThanOrEqual(400);
  expect(social.y).toBeGreaterThanOrEqual(logo.y + logo.height - 1);
});
