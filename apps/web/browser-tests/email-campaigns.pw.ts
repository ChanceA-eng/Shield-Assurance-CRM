import { test, expect } from '@playwright/test';

const leadId = '10000000-0000-4000-8000-000000000002';
const clientId = '10000000-0000-4000-8000-000000000003';
const lead = {
  id: leadId, kind: 'lead', full_name: 'Campaign fixture contractor', email: 'fixture@example.invalid',
  company: 'Fixture business', status: 'new', account_id: null,
};
const account = {
  id: clientId, kind: 'client', full_name: 'Fixture insured account', email: 'account@example.invalid',
  company: null, status: 'active',
};
const template = {
  id: 'campaign-template', name: 'Prospect introduction', category: 'Inquiry',
  subject: 'A review for {{contact_name}}', email_body: 'Hi {{contact_name}}, can we schedule a review?',
  sms_body: 'Can we schedule a review, {{contact_name}}?', archived: false, revision: 2, builtin: false,
};

function campaignResponse(ready = true, withAccounts = false) {
  return {
    campaigns: [],
    eligibleLeads: withAccounts ? [lead, account] : [lead],
    providerReadiness: { gmail: ready, resend: false },
  };
}

async function mockWorkspace(page: import('@playwright/test').Page, ready = true, options: { withAccounts?: boolean; saves?: Array<Record<string, unknown>> } = {}) {
  await page.route('**/api/email-campaigns', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { campaign: Record<string, unknown> };
      options.saves?.push(body.campaign);
      return route.fulfill({ status: 201, json: { campaign: {
        id: 'campaign-draft-1', created_by: 'agent-1', ...body.campaign,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        provider_campaign_id: null, last_error: null,
      } } });
    }
    return route.fulfill({ json: campaignResponse(ready, options.withAccounts) });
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
  await expect(page.getByRole('tab', { name: 'Delivery', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Settings', exact: true })).toHaveCount(0);
  await expect(page.getByText('Instantly', { exact: true })).toHaveCount(0);
});

test('new campaign uses a focused four-step builder and saves without provider readiness', async ({ page }) => {
  await mockWorkspace(page, false);
  await page.goto('/browser-tests/campaign-workspace-harness.html?view=builder', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('Campaign name is required.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Campaign title')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Campaign title')).toBeFocused();
  await expect(page.getByText('Select at least one contact.', { exact: true })).toBeVisible();
  await page.getByLabel('Campaign title').fill('Canvas campaign');
  await expect(page.getByRole('tab', { name: 'Audience', exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Campaign fixture contractor', exact: true }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Add at least one email or task action.');
  await page.getByRole('button', { name: 'Add email', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Canvas mode' })).toBeVisible();
  await page.getByLabel('Email action subject', { exact: true }).fill('A blank campaign');
  await page.getByLabel('Email action preheader', { exact: true }).fill('Built from scratch');
  await page.getByLabel('Email body', { exact: true }).fill('A campaign written from a blank canvas.');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText(/needs connection or deployment setup before sending/)).toBeVisible();
  await page.getByRole('checkbox', { name: 'Activate campaign at launch' }).check();
  await page.getByRole('button', { name: /Prepare previews/ }).click();
  await expect(page.getByLabel('Subject', { exact: true })).toHaveValue('A blank campaign');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Reviewed campaign message for the contractor.');
  await page.getByRole('checkbox', { name: /I reviewed the audience/ }).check();
  await page.getByRole('button', { name: 'Launch campaign', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Campaign saved. Choose or configure My Gmail before launch.');
});

test('ready provider schedules a reviewed campaign after preview', async ({ page }) => {
  const launches: Array<Record<string, unknown>> = [];
  await mockWorkspace(page, true);
  await page.route('**/api/email-campaigns/**/launch', async (route) => {
    if (route.request().method() === 'POST') {
      launches.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ json: { status: 'scheduled', count: 1 } });
    }
    return route.fulfill({ json: campaignResponse(true) });
  });
  await page.goto('/browser-tests/campaign-workspace-harness.html?view=builder', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Campaign title').fill('Ready campaign');
  await page.getByRole('checkbox', { name: 'Campaign fixture contractor', exact: true }).check();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('tab', { name: 'Content', exact: true }).click();
  await page.getByRole('button', { name: 'Add email', exact: true }).click();
  await page.getByLabel('Email action subject').fill('A review for {{contact_name}}');
  await page.getByLabel('Email body', { exact: true }).fill('Hi {{contact_name}}, can we schedule a review?');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Activate campaign at launch' }).check();
  await page.getByRole('button', { name: /Prepare previews/ }).click();
  await page.getByRole('checkbox', { name: /I reviewed the audience/ }).check();
  await page.getByRole('button', { name: 'Launch campaign', exact: true }).click();
  await expect.poll(() => launches.length).toBe(1);
  expect(launches[0]).toMatchObject({ acknowledged: true });
});

test('manual audience includes accounts and saves account recipients', async ({ page }) => {
  const saves: Array<Record<string, unknown>> = [];
  await mockWorkspace(page, true, { withAccounts: true, saves });
  await page.goto('/browser-tests/campaign-workspace-harness.html?view=builder', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Campaign title').fill('Renewal reminder');
  const audienceType = page.getByRole('group', { name: 'Audience type' });
  await expect(audienceType.getByRole('button', { name: 'All (2)' })).toBeVisible();
  await audienceType.getByRole('button', { name: 'Accounts (1)' }).click();
  await expect(page.getByText('Campaign fixture contractor')).toHaveCount(0);
  await page.getByRole('checkbox', { name: /Fixture insured account/ }).check();
  await audienceType.getByRole('button', { name: 'Leads (1)' }).click();
  await page.getByRole('checkbox', { name: /Campaign fixture contractor/ }).check();
  await page.getByRole('button', { name: 'Save draft', exact: true }).first().click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0].audience).toEqual(expect.arrayContaining([
    expect.objectContaining({ clientId, leadId: null, email: 'account@example.invalid' }),
    expect.objectContaining({ leadId, clientId: null, email: 'fixture@example.invalid' }),
  ]));
});

test('event campaign exposes trigger, rules and timed action summary', async ({ page }) => {
  await mockWorkspace(page, true);
  await page.goto('/browser-tests/campaign-workspace-harness.html?view=builder', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Campaign title').fill('New lead follow-up');
  await page.getByLabel('Campaign trigger').selectOption('new_lead');
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByLabel('Rule 1 field').selectOption('business');
  await page.getByLabel('Rule 1 operator').selectOption('contains');
  await page.getByLabel('Rule 1 value').fill('contractor');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('New lead', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add email', exact: true }).click();
  await page.getByLabel('Email action day').fill('3');
  await expect(page.getByText('Day 3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  await page.getByLabel('Task action title').fill('Call the new lead');
});
