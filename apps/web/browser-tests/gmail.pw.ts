import { ownerTest, expect, leadId } from './workspace-fixtures';

const replyId = '168413e9-a6a4-4dff-a8bf-8f8df83dace6';
ownerTest('private Gmail reads formatted conversations and keeps linking explicit on mobile', async ({ page, settingsOwner }) => {
  void settingsOwner;
  const shared: unknown[] = [];
  const sent: Array<Record<string, unknown>> = [];
  const replyPreview = { threadId: 't1', to: 'client@example.invalid', subject: 'Re: Policy update',
    inReplyTo: '<latest@example.invalid>', references: '' };
  let imageRequests = 0;
  await page.route('**/api/sales-templates?**', (route) => route.fulfill({ json: { templates: [], facts: {}, recommended: [], canManage: false } }));
  await page.route('https://images.example.invalid/**', (route) => {
    imageRequests++;
    return route.fulfill({ contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64') });
  });
  await page.route('**/api/gmail/private**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/send')) {
      sent.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ json: { status: 'sent' } });
    }
    if (route.request().method() === 'POST') {
      shared.push(route.request().postDataJSON());
      return route.fulfill({ json: { linked: 2 } });
    }
    if (url.searchParams.has('contacts')) return route.fulfill({ json: { contacts: [{ kind: 'lead', id: leadId, name: 'Taylor Client', email: 'client@example.invalid' }] } });
    if (url.searchParams.has('thread')) return route.fulfill({ json: { replyPreview, messages: [
      { id: 'm1', from: 'Old Sender', to: 'agent@example.invalid', outbound: false, date: '2026-10-01T12:00:00Z', text: 'Old message', html: '', attachments: [] },
      { id: 'm2', from: 'New Sender', to: 'agent@example.invalid', outbound: true, date: '2026-10-02T12:00:00Z', text: 'Plain message',
        html: '<table width="600"><tr><td>Workflow status</td><td>Job details</td></tr></table><p>Hello <b>formatted</b></p><img src="https://images.example.invalid/tracker.gif" alt="Logo">',
        attachments: [{ name: 'policy.pdf' }] },
    ] } });
    return route.fulfill({ json: { email: 'agent@example.invalid', sharedSync: false, nextPageToken: null,
      threads: [{ id: 't1', from: 'New Sender', subject: 'Policy update', date: '2026-10-02T12:00:00Z', snippet: 'Quick update', unread: true, isContact: true }] } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/communication', { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'My Gmail' }).click();
  const inbox = page.getByRole('region', { name: 'Private Gmail inbox' });
  await expect(inbox.getByText('Quick update')).toBeVisible();
  await inbox.getByRole('button', { name: /New Sender/ }).click();
  await expect(inbox.locator('[data-conversation-message="inbound"]')).toContainText('Old message');
  await expect(inbox.locator('[data-conversation-message="outbound"]')).toContainText('Plain message');
  await expect(inbox.getByLabel('Message body')).toBeVisible();
  await expect(inbox.getByText('Reply to client@example.invalid', { exact: false })).toBeVisible();
  await expect(inbox.frameLocator('iframe').getByText('formatted')).toBeVisible();
  await expect(inbox.frameLocator('iframe').getByText('Workflow status')).toBeVisible();
  expect(await inbox.locator('iframe').evaluate((frame) => frame.getBoundingClientRect().width)).toBeGreaterThanOrEqual(600);
  expect(imageRequests).toBe(0);
  await inbox.getByRole('button', { name: /Show external images/ }).click();
  await expect.poll(() => imageRequests).toBe(1);
  await inbox.getByRole('button', { name: 'Show plain text' }).click();
  await expect(inbox.getByText('Plain message')).toBeVisible();
  await inbox.getByRole('button', { name: 'Show formatted email' }).click();
  await expect(inbox.getByText(/policy.pdf/)).toBeVisible();
  await expect(inbox.locator('[data-conversation-history]')).toHaveCount(1);
  await expect(inbox.locator('[data-conversation-message]')).toHaveCount(2);
  await inbox.getByLabel('Message body').fill('Thanks for the update.');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('banner').getByRole('tab', { name: 'CRM conversations' }).click();
  await expect(inbox.getByLabel('Message body')).toHaveValue('Thanks for the update.');
  await expect(inbox.getByLabel('Use Shield signature')).not.toBeChecked();
  await inbox.getByLabel('Use Shield signature').check();
  page.once('dialog', (dialog) => dialog.dismiss());
  await inbox.getByRole('button', { name: 'Back' }).click();
  await expect(inbox.getByLabel('Message body')).toHaveValue('Thanks for the update.');
  await inbox.getByRole('button', { name: 'Send email' }).click();
  await expect(inbox.getByRole('status')).toContainText('Sent through your Gmail account.');
  await expect(inbox.locator('[data-conversation-history]')).toHaveCount(1);
  await expect(inbox.locator('[data-conversation-message]')).toHaveCount(2);
  expect(sent[0]).toMatchObject({ mode: 'reply', replyPreview, body: 'Thanks for the update.', useSignature: true });
  expect(sent[0]?.requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(shared).toHaveLength(0);
  await inbox.getByRole('button', { name: 'Link to record' }).click();
  await inbox.getByLabel('Find a lead or account').fill('Taylor');
  await inbox.getByRole('button', { name: 'Find', exact: true }).click();
  await inbox.getByLabel('Record to link').selectOption(`lead:${leadId}`);
  page.once('dialog', (dialog) => dialog.accept());
  await inbox.getByRole('button', { name: 'Link to record', exact: true }).last().click();
  await expect(inbox.getByRole('status')).toContainText('2 message(s) linked');
  expect(shared).toMatchObject([{ thread: 't1', type: 'lead', record: leadId, confirmShare: true }]);
  await inbox.getByRole('button', { name: 'Back' }).click();
  await expect(inbox.getByText('Quick update')).toBeVisible();
  await expect(inbox.locator('[data-conversation-history]')).toHaveCount(0);
  await inbox.getByRole('button', { name: /New Sender/ }).click();
  await expect(inbox.locator('[data-conversation-message]')).toHaveCount(2);
  await expect(inbox.getByLabel('Message body')).toBeVisible();
  await inbox.getByRole('button', { name: 'Back' }).click();
  await inbox.getByRole('button', { name: 'New email' }).click();
  await inbox.getByLabel('Email recipient').fill('new@example.invalid');
  await inbox.getByLabel('Message subject').fill('Hello');
  await inbox.getByLabel('Message body').fill('New message.');
  await expect(inbox.getByLabel('Use Shield signature')).not.toBeChecked();
  await inbox.getByRole('button', { name: 'Send email' }).click();
  await expect(inbox.getByRole('status')).toContainText('Sent through your Gmail account.');
  expect(sent[1]).toMatchObject({ mode: 'new', to: 'new@example.invalid', subject: 'Hello', body: 'New message.', useSignature: false });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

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
  await page.locator('[data-message-composer="email"]').getByRole('button', { name: 'Expand', exact: true }).click();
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
  await page.locator('[data-message-composer="email"]').getByRole('button', { name: 'Expand', exact: true }).click();
  await page.locator('[data-message-composer="email"] select').selectOption('gmail');
  await page.getByRole('button', { name: 'Reply to an email', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Gmail threads' });
  await panel.getByLabel('Email to reply to').selectOption(replyId);
  await panel.getByRole('button', { name: 'Draft reply with AI' }).click();
  await expect(panel.getByRole('alert')).toContainText('not authorized');
  await expect(page.getByLabel('Message body')).toHaveValue('');
  expect(sends).toBe(0);
});
