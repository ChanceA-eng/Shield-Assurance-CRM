import { test, expect } from '@playwright/test';

const leadId = '10000000-0000-4000-8000-000000000002';

const lead = {
  id: leadId, full_name: 'Campaign fixture contractor', email: 'fixture@example.invalid',
  company: 'Fixture business', status: 'new', account_id: null,
};
const template = {
  id: 'campaign-template', name: 'Prospect introduction', category: 'First contact',
  subject: 'A review for {{contact_name}}', email_body: 'Hi {{contact_name}}, can we schedule a review?',
  sms_body: 'Can we schedule a review, {{contact_name}}?', archived: false, revision: 2, builtin: false,
};

function response(ready = true) {
  return {
    campaigns: [],
    eligibleLeads: [lead],
    configuration: {
      ready, apiKeyConfigured: ready, webhookSecretConfigured: ready,
      unsubscribeConfigured: ready, senderDomainsConfigured: ready,
      issues: ready ? [] : ['Set INSTANTLY_API_KEY in the web deployment environment.'],
    },
    senderDomains: ready ? ['prospecting.example'] : [],
  };
}

test('campaign workspace combines list, studio and settings with a clean loading state', async ({ page }) => {
  let release: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/instantly/campaigns', async (route) => {
    await waiting;
    await route.fulfill({ json: response(false) });
  });
  await page.route('**/api/sales-templates', (route) => route.fulfill({ json: { templates: [template], canManage: true, canArchive: true } }));
  await page.route('**/api/outreach?**', (route) => route.fulfill({ json: {
    settings: { approval_mode: true, daily_send_cap: 10, send_window_start: 8, send_window_end: 17,
      opt_out_footer: '', sender_profile: {} },
    agent_outreach_enabled: false, sent_today: 0, pending: [], enrollments: [], recent: [], opt_outs: 0,
  } }));
  await page.goto('/browser-tests/campaign-workspace-harness.html', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Loading campaigns...', { exact: true })).toBeVisible();
  release();
  await expect(page.getByText('No campaigns yet.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New campaign', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Campaigns', exact: true, level: 2 })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Studio', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Delivery', exact: true }).click();
  await expect(page.getByText('Awaiting approval', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/campaign-workspace-harness\.html$/);
  await page.getByRole('tab', { name: 'Campaigns', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page.getByText('Set INSTANTLY_API_KEY in the web deployment environment.', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Studio', exact: true }).click();
  await expect(page.getByText('Campaign email designs', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Prospect introduction/ }).click();
  await page.getByRole('button', { name: 'Use in campaign', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Campaigns', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: /Prospect introduction/ })).toHaveAttribute('aria-pressed', 'true');
});

test('creates a paused campaign from audience, studio content, settings and preview', async ({ page }) => {
  const creates: Array<Record<string, unknown>> = [];
  await page.route('**/api/instantly/campaigns', async (route) => {
    if (route.request().method() === 'POST') {
      creates.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ status: 201, json: { campaign: { id: 'campaign-1', status: 'ready' }, message: 'Campaign is staged and paused.' } });
    }
    return route.fulfill({ json: response() });
  });
  await page.route('**/api/sales-templates', async (route) => {
    if (route.request().method() === 'POST') return route.fulfill({ json: {
      subject: 'A review for Campaign fixture contractor',
      body: 'Hi Campaign fixture contractor, can we schedule a review?',
      template: { id: template.id, revision: template.revision },
    } });
    return route.fulfill({ json: { templates: [template], canManage: true, canArchive: true } });
  });
  await page.goto('/browser-tests/campaign-workspace-harness.html', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'New campaign', exact: true }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: /Prospect introduction/ }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Campaign name', { exact: true }).fill('June follow-up');
  await page.getByLabel('Dedicated sender mailboxes', { exact: true }).fill('sender@prospecting.example');
  await page.getByRole('button', { name: 'Preview campaign', exact: true }).click();
  await expect(page.getByLabel(`Subject for ${lead.full_name}`)).toHaveValue('A review for Campaign fixture contractor');
  await page.getByLabel(`Message for ${lead.full_name}`).fill('Reviewed campaign message for the contractor.');
  await page.getByRole('button', { name: 'Create paused campaign', exact: true }).click();
  await expect(page.getByText('Campaign is staged and paused.', { exact: true })).toBeVisible();
  expect(creates).toHaveLength(1);
  expect(creates[0]).toMatchObject({
    name: 'June follow-up', senderAccounts: ['sender@prospecting.example'], dailyLimit: 10,
    drafts: [{ leadId, subject: 'A review for Campaign fixture contractor', body: 'Reviewed campaign message for the contractor.' }],
  });
});

test('active campaigns retain confirmed pausing', async ({ page }) => {
  let operations = 0;
  await page.route('**/api/instantly/campaigns', (route) => route.fulfill({
    json: { ...response(), campaigns: [{
      id: 'fixture-campaign', name: 'Active fixture', status: 'active', daily_limit: 5,
      sender_accounts: ['sender@prospecting.example'], last_error: null, created_at: new Date().toISOString(),
    }] },
  }));
  await page.route('**/api/sales-templates', (route) => route.fulfill({ json: { templates: [] } }));
  await page.route('**/api/instantly/campaigns/*', async (route) => {
    operations++;
    await route.fulfill({ json: {} });
  });
  await page.goto('/browser-tests/campaign-workspace-harness.html', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(operations).toBe(0);
});
