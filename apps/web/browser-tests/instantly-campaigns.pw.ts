import { test, expect } from '@playwright/test';

const leadId = '10000000-0000-4000-8000-000000000002';
const lead = {
  id: leadId, full_name: 'Campaign fixture contractor', email: 'fixture@example.invalid',
  company: 'Fixture business', status: 'new', account_id: null,
};
const template = {
  id: 'campaign-template', name: 'Prospect introduction', category: 'Inquiry',
  subject: 'A review for {{contact_name}}', email_body: 'Hi {{contact_name}}, can we schedule a review?',
  sms_body: 'Can we schedule a review, {{contact_name}}?', archived: false, revision: 2, builtin: false,
};

function campaignResponse(ready = true) {
  return {
    campaigns: [],
    eligibleLeads: [lead],
    configuration: { ready, issues: ready ? [] : ['Set INSTANTLY_API_KEY in the web deployment environment.'] },
    providerReadiness: { instantly: ready, gmail: false, resend: false },
    senderDomains: ready ? ['prospecting.example'] : [],
  };
}

async function mockWorkspace(page: import('@playwright/test').Page, ready = true) {
  await page.route('**/api/instantly/campaigns', (route) => route.fulfill({ json: campaignResponse(ready) }));
  await page.route('**/api/email-campaigns', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { campaign: Record<string, unknown> };
      return route.fulfill({ status: 201, json: { campaign: {
        id: 'campaign-draft-1', created_by: 'agent-1', ...body.campaign,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        provider_campaign_id: null, last_error: null,
      } } });
    }
    return route.fulfill({ json: { campaigns: [] } });
  });
  await page.route('**/api/gmail', (route) => route.fulfill({ json: { connection: null } }));
  await page.route('**/api/sales-templates', async (route) => {
    if (route.request().method() === 'POST') return route.fulfill({ json: {
      subject: 'A review for Campaign fixture contractor',
      body: 'Hi Campaign fixture contractor, can we schedule a review?',
      template: { id: template.id, revision: template.revision },
    } });
    return route.fulfill({ json: { templates: [template], canManage: true, canArchive: true } });
  });
}

test('campaign index separates management from building', async ({ page }) => {
  await mockWorkspace(page, false);
  await page.goto('/browser-tests/campaign-workspace-harness.html', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('link', { name: 'New campaign', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('tab', { name: 'all', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Email Library', exact: true })).toBeVisible();
  await expect(page.getByText('Set INSTANTLY_API_KEY in the web deployment environment.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Delivery', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Settings', exact: true })).toHaveCount(0);
});

test('new campaign uses a focused four-step builder and saves without provider readiness', async ({ page }) => {
  const staged: Array<Record<string, unknown>> = [];
  await mockWorkspace(page, false);
  await page.route('**/api/instantly/campaigns', async (route) => {
    if (route.request().method() === 'POST') {
      staged.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ status: 409, json: { message: 'Instantly needs provider configuration before launch. The campaign draft remains saved.' } });
    }
    return route.fulfill({ json: campaignResponse(false) });
  });
  await page.goto('/browser-tests/campaign-workspace-harness.html?view=builder', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('tab', { name: '1. Audience', exact: true })).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Save & continue/ }).click();
  await page.getByRole('button', { name: /Prospect introduction/ }).click();
  await page.getByRole('button', { name: /Save & continue/ }).click();
  await expect(page.getByText(/needs connection or deployment setup before sending/)).toBeVisible();
  await page.getByRole('button', { name: /My Gmail/ }).click();
  await expect(page.getByText(/My Gmail needs connection or deployment setup/)).toBeVisible();
  await page.getByRole('button', { name: /Instantly/ }).click();
  await page.getByLabel('Sender identity', { exact: true }).fill('sender@prospecting.example');
  await page.getByRole('button', { name: /Prepare previews/ }).click();
  await expect(page.getByLabel('Subject', { exact: true })).toHaveValue('A review for Campaign fixture contractor');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Reviewed campaign message for the contractor.');
  await page.getByRole('checkbox', { name: /I reviewed the audience/ }).check();
  await page.getByRole('button', { name: 'Launch campaign', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Campaign saved. Choose or configure Instantly before launch.');
  expect(staged).toHaveLength(0);
});

test('ready provider creates a paused campaign after review', async ({ page }) => {
  const staged: Array<Record<string, unknown>> = [];
  await mockWorkspace(page, true);
  await page.route('**/api/instantly/campaigns', async (route) => {
    if (route.request().method() === 'POST') {
      staged.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ status: 201, json: { campaign: { id: 'legacy-1', status: 'ready' }, message: 'Campaign staged and paused.' } });
    }
    return route.fulfill({ json: campaignResponse(true) });
  });
  await page.goto('/browser-tests/campaign-workspace-harness.html?view=builder', { waitUntil: 'domcontentloaded' });
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Save & continue/ }).click();
  await page.getByRole('button', { name: /Prospect introduction/ }).click();
  await page.getByRole('button', { name: /Save & continue/ }).click();
  await page.getByLabel('Sender identity', { exact: true }).fill('sender@prospecting.example');
  await page.getByRole('button', { name: /Prepare previews/ }).click();
  await page.getByRole('checkbox', { name: /I reviewed the audience/ }).check();
  await page.getByRole('button', { name: 'Launch campaign', exact: true }).click();
  await expect.poll(() => staged.length).toBe(1);
  expect(staged[0]).toMatchObject({
    name: 'Untitled campaign', senderAccounts: ['sender@prospecting.example'], dailyLimit: 10,
    drafts: [{ leadId, subject: 'A review for Campaign fixture contractor' }],
  });
});
