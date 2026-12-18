import { test, expect } from '@playwright/test';

test('groups intake actions and preserves drafts and request operations', async ({ page }) => {
  const templateId = 'a3db2f75-a682-4d14-8c76-693b4f123456';
  const questionId = 'c3db2f75-a682-4d14-8c76-693b4f123456';
  const fileId = 'd3db2f75-a682-4d14-8c76-693b4f123456';
  const design = { name: 'Sample template', questions: [
    { id: questionId, label: 'Full name', type: 'text', required: true, options: [], field: 'full_name' },
  ] };
  const row = { id: templateId, recipient: 'sample@example.invalid', recipient_name: 'Sample client', state: 'submitted',
    expires_at: '2099-01-01', target_type: 'lead', target_id: 'f4a2328d-48d3-4be9-9896-81e69d8ea4f6', can_reopen: true,
    current_values: { full_name: 'Original' }, files: [{ id: fileId, revision: 1, name: 'sample.pdf', state: 'clean' }],
    submissions: [{ id: fileId, revision: 1, answers: { [questionId]: 'New name' }, design, state: 'needs_review',
      contact: { first_name: 'Sample', last_name: 'Client' }, created_at: '2099-01-01T00:00:00Z' }] };
  const actions: string[] = [];
  await page.route('**/api/gmail', (route) => route.fulfill({ json: { connection: null } }));
  await page.route('**/api/questionnaires**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: new URL(route.request().url()).searchParams.get('action') === 'templates'
      ? [{ id: templateId, owner_id: null, revision: 1, source_id: null, ...design }] : [row] });
    const body = route.request().postDataJSON() as { action: string };
    actions.push(body.action);
    if (body.action === 'review') row.submissions[0].state = 'accepted';
    return route.fulfill({ json: body.action === 'create_request' ? {
      request: { id: templateId, expires_at: new Date(Date.now() + 86400000).toISOString() }, path: `/secure-intake/${'a'.repeat(43)}`,
    } : {} });
  });

  await page.goto('/browser-tests/intake-workspace-harness.html');
  const dialog = page.getByRole('dialog', { name: 'Intake requests' });
  await dialog.getByRole('button', { name: 'Sample template' }).click();
  await expect(dialog.getByRole('button', { name: 'Sample template' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByLabel('Question 1').fill('Edited question');
  await dialog.getByLabel('Recipient name').fill('Sample client');
  await dialog.getByLabel('Recipient email').fill('sample@example.invalid');
  await dialog.getByRole('button', { name: 'Requests & submissions' }).click();
  await expect(dialog.getByLabel('Question 1')).toBeHidden();
  await dialog.getByText('Sample client · submitted · Needs review').click();
  await expect(dialog.getByRole('link', { name: 'Open record' })).toHaveClass(/crm-button/);
  await expect(dialog.getByRole('link', { name: 'Download' })).toHaveAttribute('href', `/api/questionnaires/files/${fileId}`);
  await dialog.getByRole('checkbox', { name: 'Apply to full name (currently: Original)' }).check();
  await dialog.getByRole('button', { name: 'Accept reviewed answers' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Submission reviewed. Selected fields applied.');
  await dialog.getByRole('button', { name: 'Create request' }).click();
  await expect(dialog.getByLabel('Question 1')).toHaveValue('Edited question');
  await expect(dialog.getByLabel('Recipient email')).toHaveValue('sample@example.invalid');
  await dialog.getByRole('button', { name: 'Generate link' }).click();
  await expect(dialog.getByRole('link', { name: 'Open email app' })).toHaveClass(/crm-button/);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  expect(actions).toEqual(['review', 'create_request', 'invitation']);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await dialog.locator('a, button').evaluateAll((elements) => elements.some((element) => element.classList.contains('underline')))).toBe(false);
});

test('new templates can request multiple documents and retain them in a generated request', async ({ page }) => {
  const templates: Array<Record<string, unknown>> = [];
  const requests: Array<Record<string, unknown>> = [];
  await page.route('**/api/gmail', (route) => route.fulfill({ json: { connection: null } }));
  await page.route('**/api/questionnaires**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: new URL(route.request().url()).searchParams.get('action') === 'templates' ? templates : [] });
    const body = route.request().postDataJSON() as { action: string; id: string; design: Record<string, unknown> };
    if (body.action === 'save_template') {
      const saved = { id: body.id, owner_id: 'synthetic-agent', revision: 1, source_id: null, ...body.design };
      templates.push(saved);
      return route.fulfill({ json: saved });
    }
    requests.push(body);
    return route.fulfill({ json: { request: { id: body.id, expires_at: new Date(Date.now() + 86400000).toISOString() }, path: `/secure-intake/${'a'.repeat(43)}` } });
  });
  await page.goto('/browser-tests/intake-workspace-harness.html');
  const dialog = page.getByRole('dialog', { name: 'Intake requests' });
  await dialog.getByRole('button', { name: 'New template' }).click();
  await dialog.getByLabel('Template name').fill('Documents');
  await dialog.getByRole('button', { name: 'Add document request' }).click();
  await expect(dialog.getByLabel('Question 1')).toHaveCount(0);
  await dialog.getByLabel('Document 1').fill('Declarations page');
  await dialog.getByRole('checkbox', { name: 'Required' }).check();
  await dialog.getByRole('button', { name: 'Add document request' }).click();
  await dialog.getByLabel('Document 2').fill('Loss runs');
  await dialog.getByRole('button', { name: 'Save my template' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Your template was saved.');
  await dialog.getByLabel('Recipient name').fill('Sample client');
  await dialog.getByLabel('Recipient email').fill('sample@example.invalid');
  await dialog.getByRole('button', { name: 'Generate link' }).click();
  await expect(dialog.getByLabel('New request link')).toBeVisible();
  expect(requests[0].design).toMatchObject({ name: 'Documents', questions: [
    { label: 'Declarations page', type: 'file', required: true },
    { label: 'Loss runs', type: 'file', required: false },
  ] });
});
