import { ownerTest, expect, leadId } from './workspace-fixtures';

const replyId = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
ownerTest('Gmail reply shows own sender, safe imported content and retries with the same send ID', async ({ page, settingsOwner }) => {
  void settingsOwner;
  const requests: Array<Record<string, unknown>> = [];
  await page.route('**/api/gmail/threads?**', (route) => route.fulfill({ json: {
    enabled: true, next_offset: null, sender: { name: 'Taylor', email: 'taylor@example.invalid', status: 'connected' },
    rows: [{ id: replyId, subject: 'Your request', body: '<script>unsafeMarkup()</script>\nPlease call me.', direction: 'inbound', sent_at: '2026-10-31T12:00:00Z',
      gmail_url: 'https://mail.google.com/mail/u/taylor@example.invalid/#all/thread1',
      metadata: { gmail_thread_id: 'thread1', from: 'leo@example.invalid', attachments: [{ name: 'policy.pdf', imported: false }] } }],
  } }));
  await page.route('**/api/gmail', (route) => route.fulfill({ json: {
    connection: { email: 'taylor@example.invalid', status: 'connected', sync_enabled: true },
  } }));
  await page.route('**/api/communication-log', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    requests.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: requests.length === 1 ? 503 : 200, json: requests.length === 1
      ? { message: 'Gmail acceptance is uncertain. Do not resend.' } : { ok: true, delivery_status: 'accepted_by_provider' } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/leads?lead=${leadId}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await page.locator('[data-message-composer="email"] select').selectOption('gmail');
  await page.getByRole('button', { name: 'Reply to an email', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Gmail threads' });
  await expect(panel).toContainText('taylor@example.invalid');
  await panel.getByLabel('Email to reply to').selectOption(replyId);
  await expect(panel.locator('[data-conversation-message]')).toContainText('From: leo@example.invalid');
  await expect(panel.locator('[data-conversation-message]')).toContainText('Please call me.');
  await expect(panel).not.toContainText('unsafeMarkup()');
  await expect(panel.locator('script')).toHaveCount(0);
  await expect(panel).toContainText('policy.pdf (not imported)');
  await expect(panel.getByRole('link', { name: 'View in Gmail', exact: true })).toHaveAttribute('href', 'https://mail.google.com/mail/u/taylor@example.invalid/#all/thread1');
  await page.getByRole('button', { name: 'Close Reply to an email' }).click();
  await page.getByLabel('Message body').fill('I can help with that request.');
  await expect(page.getByLabel('Message body')).toHaveValue('I can help with that request.');
  const composer = page.locator('[data-message-composer="email"]');
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[role="alert"]').filter({ hasText: 'acceptance is uncertain' })).toBeVisible();
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByLabel('Message body')).toHaveValue('');
  expect(requests).toHaveLength(2);
  expect(requests[0]?.request_id).toBe(requests[1]?.request_id);
  expect(requests[0]).toMatchObject({ lead_id: leadId, reply_to_message_id: replyId, subject: 'Re: Your request' });
});

ownerTest('Gmail AI privacy denial remains explicit and never sends or substitutes a reply', async ({ page, settingsOwner }) => {
  void settingsOwner;
  let sends = 0;
  await page.route('**/api/gmail/threads?**', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 403, json: { message: 'AI use of this Gmail thread is not authorized by all source agents.' } })
    : route.fulfill({ json: { enabled: true, next_offset: null, sender: { name: 'Taylor', email: 'taylor@example.invalid', status: 'connected' },
      rows: [{ id: replyId, subject: 'Question', body: 'Actual customer question.', direction: 'inbound', sent_at: '2026-10-31T12:00:00Z', metadata: { gmail_thread_id: 't1', from: 'leo@example.invalid' } }] } }));
  await page.route('**/api/gmail', (route) => route.fulfill({ json: {
    connection: { email: 'taylor@example.invalid', status: 'connected', sync_enabled: true },
  } }));
  await page.route('**/api/communication-log', (route) => { if (route.request().method() === 'POST') sends += 1; return route.fallback(); });
  await page.goto(`/leads?lead=${leadId}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await page.locator('[data-message-composer="email"] select').selectOption('gmail');
  await page.getByRole('button', { name: 'Reply to an email', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Gmail threads' });
  await panel.getByLabel('Email to reply to').selectOption(replyId);
  await panel.getByRole('button', { name: 'Draft reply with AI' }).click();
  await expect(panel.getByRole('alert')).toContainText('not authorized');
  await expect(page.getByLabel('Message body')).toHaveValue('');
  expect(sends).toBe(0);
});
