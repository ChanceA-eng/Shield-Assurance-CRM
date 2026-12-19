import { expect, test } from '@playwright/test';
import { profileSamples } from './lead-profile-fixtures';

const preview = '/browser-tests/lead-profile-harness.html';
const personal = profileSamples[0]!, commercial = profileSamples[1]!, imported = profileSamples[2]!, empty = profileSamples[4]!;

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`preview retains the original profile dimensions at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(preview);
    const profile = page.getByRole('complementary', { name: 'Lead profile' });
    const bounds = await profile.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.y).toBe(0);
    expect(bounds!.height).toBe(viewport.height);
    expect(bounds!.width).toBe(Math.min(viewport.width, 576));
    await page.getByRole('button', { name: 'Close workspace' }).click();
    await page.getByRole('combobox', { name: 'Sample profile' }).selectOption(commercial.lead.id);
    await expect(page.getByRole('heading', { name: commercial.lead.full_name, exact: true })).toBeVisible();
  });
}

for (const sample of [personal, imported, empty]) {
  test(`${sample.label} has no empty intelligence workspace or invented findings`, async ({ page }) => {
    const calls: string[] = [];
    page.on('request', (request) => { if (/\/api\/intelligence\/business-research|\/enrich/.test(request.url())) calls.push(request.url()); });
    await page.goto(`${preview}?sample=${sample.lead.id}`);
    await expect(page.getByRole('heading', { name: sample.lead.full_name, exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Research findings' })).toHaveCount(0);
    await expect(page.getByText('Business intelligence', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Call Prep', { exact: true })).toBeVisible();
    await expect(page.getByText('Email Sequence', { exact: true })).toBeVisible();
    if (sample.label === 'Website - home & auto') await expect(page.getByText('Request Context', { exact: true })).toBeVisible();
    await expect(page.getByText(/Confirm findings|Market fit and next actions/)).toHaveCount(0);
    if (sample !== empty) await expect(page.getByText('Public Records', { exact: true })).toHaveCount(0);
    expect(calls).toEqual([]);
  });
}

test('real engine facts match profile panels and retain sources on the right', async ({ page }) => {
  await page.goto(`${preview}?sample=${commercial.lead.id}`);
  const findings = page.getByRole('region', { name: 'Research findings' });
  await expect(findings.getByText('Reported power units: 3.', { exact: false })).toBeVisible();
  await expect(findings.getByText('Operating status (reported)', { exact: true })).toBeVisible();
  await expect(findings.getByText('Source: DOT registration')).toHaveCount(0);
  const help = findings.getByRole('button', { name: 'Source for Reported research' });
  await help.hover();
  await expect(page.getByRole('tooltip')).toContainText('DOT registration');
  await help.focus();
  await expect(page.getByRole('tooltip')).toContainText('2026-12-10');
  await help.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(page.getByText('Business intelligence', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Confirm findings', { exact: true })).toHaveCount(0);
});

test('imported evidence stays behind the card information control', async ({ page }) => {
  await page.goto(`${preview}?sample=${commercial.lead.id}`);
  await expect(page.getByText('Imported evidence', { exact: true })).toBeVisible();
  await expect(page.getByText('sample-businesses.csv')).toHaveCount(0);
  const info = page.getByRole('button', { name: 'About imported evidence' });
  await info.hover();
  await expect(page.getByRole('tooltip')).toContainText('sample-businesses.csv');
  await expect(page.getByRole('tooltip')).toContainText('Vendor-reported');
  await info.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('existing profile details and Call Prep and Email Sequence actions are retained', async ({ page }) => {
  const calls: unknown[] = [];
  await page.route('**/draft-outreach', async (route) => {
    calls.push(route.request().postDataJSON());
    await route.fulfill({ json: { points: ['Discuss coverage.'], cited_signals: [],
      dossier_requested: true, dossier_facts_included: ['Required coverage lines'] } });
  });
  await page.route('**/api/outreach/enroll', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enrollment: null } });
    await route.fulfill({ json: { enrollment: { id: 'preview', status: 'active', current_step: 0, total_steps: 3, next_send_at: null },
      message: 'Sample enrollment.' } });
  });
  await page.goto(`${preview}?sample=${commercial.lead.id}`);
  await expect(page.getByText('Company', { exact: true })).toBeVisible();
  await expect(page.getByText('Landscaping services', { exact: true })).toBeVisible();
  await expect(page.getByText('Renewal Calendar', { exact: true })).toBeVisible();
  await expect(page.getByText('Pension (vendor reported)', { exact: true })).toBeVisible();
  await expect(page.getByText('Sample pension provider', { exact: true })).toBeVisible();
  await expect(page.getByText('Benefits (vendor reported)', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pull DOT safety record' })).toBeVisible();
  const consent = page.getByRole('checkbox', { name: 'Include current confirmed dossier findings in this call prep only' });
  await expect(consent).not.toBeChecked();
  await page.getByRole('button', { name: 'Generate talking points' }).click();
  await expect(page.getByText('Discuss coverage.', { exact: true })).toBeVisible();
  await consent.check();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  expect(calls).toEqual([{ mode: 'talking_points', include_dossier: false }, { mode: 'talking_points', include_dossier: true }]);
  await page.getByRole('button', { name: 'Start email sequence' }).click();
  await expect(page.getByText('Sample enrollment.', { exact: true })).toBeVisible();
});

test('research failures are visible and mobile controls remain accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/research-facts', (route) => route.fulfill({ status: 503, json: { message: 'Research temporarily unavailable.' } }));
  await page.goto(preview);
  await expect(page.getByRole('alert')).toContainText('Research temporarily unavailable.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('button', { name: 'Close workspace' })).toBeVisible();
});

test('assignment, tabs and conversation drafts still work', async ({ page }) => {
  await page.goto(preview);
  await expect(page.getByRole('button', { name: 'Assign Jordan Ellis' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit lead', exact: true });
  await expect(editor.getByRole('combobox', { name: 'Assigned agent' })).toContainText('Sample agent');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Assets', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Intake requests', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  const composer = page.locator('[data-message-composer="email"]');
  await composer.getByRole('button', { name: 'Expand', exact: true }).click();
  await composer.getByLabel('Message body', { exact: true }).fill('Preserve my local draft.');
  await composer.getByRole('button', { name: 'Minimize', exact: true }).click();
  await composer.getByRole('button', { name: 'Expand', exact: true }).click();
  await expect(composer.getByLabel('Message body', { exact: true })).toHaveValue('Preserve my local draft.');
});
