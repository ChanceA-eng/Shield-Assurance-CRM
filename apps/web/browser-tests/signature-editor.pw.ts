import { expect, test } from '@playwright/test';
import { emailDocumentText, parseEmailDocument } from '@crm/shared';

test('formats a name and pastes unsupported HTML as safe text', async ({ page }) => {
  await page.goto('/browser-tests/signature-editor-harness.html');
  const editor = page.getByRole('textbox', { name: 'Name', exact: true });
  await editor.click();
  await editor.press('Control+a');
  await page.getByLabel('Name font').selectOption({ label: 'Georgia' });
  await expect(page.getByTestId('document')).toContainText('"fontFamily":"Georgia"');
  await editor.click();
  await editor.press('End');
  await editor.evaluate((element) => {
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', ' pasted text\nhttp://unsafe.invalid');
    clipboard.setData('text/html', '<span style="font-family:Unsupported"> pasted text</span><a href="javascript:alert(1)">http://unsafe.invalid</a>');
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));
  });

  await expect(editor).toContainText('Name pasted text');
  await expect(page.getByRole('status')).toContainText('Pasted as plain text');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const document = parseEmailDocument(JSON.parse(await page.getByTestId('document').innerText()));
  expect(emailDocumentText(document!)).toContain('Name pasted text\nhttp://unsafe.invalid');
});

test('formats a name from an existing signature body in the canvas', async ({ page }) => {
  await page.goto('/browser-tests/signature-editor-harness.html');
  const canvas = page.getByLabel('Editable email canvas');
  await canvas.getByText('{{agent_name}}', { exact: true }).click();
  const editor = canvas.getByRole('textbox', { name: 'Text', exact: true });
  await editor.press('Control+a');
  await canvas.getByLabel('Text font').selectOption({ label: 'Georgia' });
  await expect(page.getByTestId('signature-template')).toContainText('"fontFamily":"Georgia"');
});

test('fills the signature workspace without changing email dimensions or resize accuracy', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/api/account/signature-settings?source=fields', (route) => route.fulfill({
    json: { fields: { agent_name: 'Agent', agent_role: '', agent_email: '', agent_phone: '', agency_name: '' } },
  }));
  await page.goto('/browser-tests/signature-editor-harness.html');
  const canvas = page.getByLabel('Editable email canvas');
  const scroll = page.locator('[data-canvas-scroll]');
  await expect.poll(async () => canvas.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(800);
  const sizes = await canvas.evaluate((element) => {
    if (!(element instanceof HTMLElement)) throw new Error('Expected an HTML canvas element.');
    const scroll = element.closest<HTMLElement>('[data-canvas-scroll]')!;
    const style = getComputedStyle(scroll);
    return {
      logical: element.offsetWidth,
      visual: element.getBoundingClientRect().width,
      available: scroll.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    };
  });
  expect(sizes.logical).toBe(400);
  expect(Math.abs(sizes.visual - sizes.available)).toBeLessThan(2);
  await canvas.getByText('{{agent_name}}', { exact: true }).click();
  const toolbar = canvas.getByRole('toolbar', { name: 'text tools' });
  const toolBounds = (await toolbar.boundingBox())!;
  const scrollBounds = (await scroll.boundingBox())!;
  expect(toolBounds.x).toBeGreaterThanOrEqual(scrollBounds.x - 1);
  expect(toolBounds.x + toolBounds.width).toBeLessThanOrEqual(scrollBounds.x + scrollBounds.width + 1);
  const handle = canvas.getByRole('separator', { name: 'Drag to change width from the right' });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - sizes.visual * 0.4, box.y + box.height / 2);
  await page.mouse.up();
  await expect(page.getByTestId('signature-template')).toContainText('"width":60');
  const block = canvas.getByRole('group', { name: 'text', exact: true });
  const logicalHeight = (await block.boundingBox())!.height * sizes.logical / sizes.visual;
  const bottom = (await canvas.getByRole('separator', { name: 'Drag to change height' }).boundingBox())!;
  await page.mouse.move(bottom.x + bottom.width / 2, bottom.y + bottom.height / 2);
  await page.mouse.down();
  await page.mouse.move(bottom.x + bottom.width / 2, bottom.y + bottom.height / 2 + 20 * sizes.visual / sizes.logical);
  await page.mouse.up();
  await expect(page.getByTestId('signature-template')).toContainText(`"height":${Math.round(logicalHeight + 20)}`);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const iframe = page.locator('iframe[title="Email design preview"]');
  await expect(iframe).toBeVisible();
  await expect(iframe).toHaveAttribute('srcdoc', /width:400px;max-width:100%/);
  expect(await iframe.evaluate((element) => {
    if (!(element instanceof HTMLElement)) throw new Error('Expected an HTML preview element.');
    return element.offsetWidth;
  })).toBe(400);
  expect((await iframe.boundingBox())!.width).toBeCloseTo(sizes.available, 0);
  expect(await scroll.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

test('keeps the signature editor usable at narrow mobile widths', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/browser-tests/signature-editor-harness.html');
  const canvas = page.getByLabel('Editable email canvas');
  await expect(canvas.getByText('{{agent_name}}', { exact: true })).toBeVisible();
  expect(await page.locator('[data-canvas-scroll]').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await canvas.getByText('{{agent_name}}', { exact: true }).click();
  await expect(canvas.getByRole('textbox', { name: 'Text', exact: true })).toBeVisible();
});
