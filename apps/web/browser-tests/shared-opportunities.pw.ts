import { expect, test } from '@playwright/test';

test('shares a linked decision in both workspaces', async ({ page }) => {
  const leadId = '38b59f60-cac7-4247-bf2e-90e832f48fc1';
  const accountId = 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5';
  const match = { leadId, accountId, leadType: 'commercial_auto', accountType: 'commercial_auto',
    leadEvidence: 'a'.repeat(64), accountEvidence: 'b'.repeat(64) };
  let disposition: string | null = null;
  let notes = '';
  let revision: number | null = null;
  const writes: unknown[] = [];
  const shared = () => ({ match, leadRevision: null, accountRevision: null, revision,
    decision: disposition ? { disposition, notes, revision } : null,
    conflict: false, supersedesLocal: revision !== null, canEdit: true });
  const status = () => disposition ? { disposition, notes, revision, assigned_to: 'actor' } : null;
  await page.route('**/api/leads/opportunities/shared-decisions', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    disposition = body.disposition; notes = body.notes; revision = (revision ?? 0) + 1;
    return route.fulfill({ json: { id: 'shared', revision } });
  });
  await page.route('**/api/leads/opportunities?**', (route) => route.fulfill({ json: {
    page: 0, total: 1, total_groups: 1, decision_warning: null, shared_warning: null, linked_account_assets_limited: false,
    items: [{ lead_id: leadId, lead_name: 'Synthetic lead', can_edit_decisions: true, linked_account: true,
      accessible_account: { id: accountId, name: 'Synthetic account' },
      priority: { category: 'recorded_exposure', reason: 'Recorded assets', renewal_date: null },
      suggestions: [{ type: 'commercial_auto', title: 'Review commercial auto coverage', evidence: 'One vehicle is recorded.',
        next_step: 'Confirm coverage.', evidence_key: match.leadEvidence, decision: status(), decision_revision: null, shared: shared() }] }],
  } }));
  await page.route('**/api/retention/renewals**', (route) => route.fulfill({ json:
    new URL(route.request().url()).searchParams.has('summary')
      ? { summary: { renewing_policies: 0, renewing_clients: 0, sales_clients_without_renewal: 1, high_premium_clients: 0, overdue_policies: 0 } }
      : { page: 0, total: 0, items: [], settings: { premium_percent: 10, premium_dollars: null, revision: 1 },
        can_edit_settings: false, setup_warning: null, review_warning: null },
  }));
  await page.route('**/api/retention?**', (route) => route.fulfill({ json: {
    page: 0, total: 1, can_edit_decisions: true, can_assign_review: false, viewer_id: 'actor',
    items: [{ account_id: accountId, account_name: 'Synthetic account', assigned_to: null, recorded_policy_count: 1,
      recorded_assets: { vehicles: 1, properties: 0, equipment: 0, drivers: 0 },
      priority: { category: 'recorded_exposure', reason: 'Recorded assets', renewal_date: null },
      suggestions: [{ type: 'commercial_auto', title: 'Review commercial auto coverage', evidence: 'One vehicle is recorded.',
        question: 'Review existing coverage.', evidence_key: match.accountEvidence, decision: status(), decision_revision: null, shared: shared() }] }],
  } }));

  await page.goto('/browser-tests/lead-opportunities-harness.html');
  await page.getByRole('button', { name: 'Record decision: Review commercial auto coverage' }).click();
  await page.getByLabel('Decision').selectOption('follow_up');
  await page.getByLabel('Notes').fill('Call client');
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByText('Status: follow up · Call client')).toBeVisible();
  expect(writes[0]).toMatchObject({ lead_id: leadId, account_id: accountId, revision: null, disposition: 'follow_up' });

  await page.goto('/browser-tests/retention-harness.html');
  await page.getByRole('button', { name: 'Sales opportunities', exact: true }).click();
  await page.getByRole('button', { name: 'Synthetic account' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Status: follow up/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Update opportunity' }).click();
  await dialog.getByLabel('Decision').selectOption('reviewed');
  await dialog.getByLabel('Notes (optional)').fill('Completed');
  await dialog.getByRole('button', { name: 'Save decision' }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes[1]).toMatchObject({ lead_id: leadId, account_id: accountId, revision: 1, disposition: 'reviewed', notes: 'Completed' });

  await page.goto('/browser-tests/lead-opportunities-harness.html');
  await expect(page.getByText('Status: reviewed · Completed')).toBeVisible();
});

test('saves an account review for all matching leads', async ({ page }) => {
  const accountId = 'd0b0cd9e-31fb-4a1e-99ab-cd33220adca5';
  const leadIds = ['38b59f60-cac7-4247-bf2e-90e832f48fc1', '66666666-6666-4666-8666-666666666666'];
  const sharedReviews = leadIds.map((leadId) => ({
    match: { leadId, accountId, leadType: 'commercial_auto', accountType: 'commercial_auto',
      leadEvidence: 'a'.repeat(64), accountEvidence: 'b'.repeat(64) },
    leadRevision: null, accountRevision: null, revision: null, decision: null,
    conflict: false, supersedesLocal: false, canEdit: true,
  }));
  let write: unknown;
  await page.route('**/api/leads/opportunities/shared-decisions/batch', (route) => {
    write = route.request().postDataJSON();
    return route.fulfill({ json: { saved: true } });
  });
  await page.route('**/api/retention/renewals**', (route) => route.fulfill({ json:
    new URL(route.request().url()).searchParams.has('summary')
      ? { summary: { renewing_policies: 0, renewing_clients: 0, sales_clients_without_renewal: 1, high_premium_clients: 0, overdue_policies: 0 } }
      : { page: 0, total: 0, items: [], settings: { premium_percent: 10, premium_dollars: null, revision: 1 },
        can_edit_settings: false, setup_warning: null, review_warning: null },
  }));
  await page.route('**/api/retention?**', (route) => route.fulfill({ json: {
    page: 0, total: 1, can_edit_decisions: true, can_assign_review: false, viewer_id: 'actor',
    items: [{ account_id: accountId, account_name: 'Synthetic account', assigned_to: null, recorded_policy_count: 1,
      recorded_assets: { vehicles: 1, properties: 0, equipment: 0, drivers: 0 },
      priority: { category: 'recorded_exposure', reason: 'Recorded assets', renewal_date: null },
      suggestions: [{ type: 'commercial_auto', title: 'Review commercial auto coverage', evidence: 'One vehicle is recorded.',
        question: 'Review existing coverage.', evidence_key: 'b'.repeat(64), decision: null, decision_revision: null, sharedReviews }] }],
  } }));
  await page.goto('/browser-tests/retention-harness.html');
  await page.getByRole('button', { name: 'Sales opportunities', exact: true }).click();
  await page.getByRole('button', { name: 'Synthetic account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Update opportunity' }).click();
  await dialog.getByLabel('Decision').selectOption('reviewed');
  await dialog.getByRole('button', { name: 'Save decision' }).click();
  await expect(dialog).toHaveCount(0);
  expect(write).toMatchObject({ account_id: accountId, account_type: 'commercial_auto', disposition: 'reviewed',
    entries: leadIds.map((leadId) => expect.objectContaining({ lead_id: leadId })) });
});
