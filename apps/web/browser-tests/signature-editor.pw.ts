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
