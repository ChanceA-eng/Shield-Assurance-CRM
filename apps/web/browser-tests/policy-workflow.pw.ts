import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`assigns an open lead with notes and appointments at ${viewport.width}px`, async ({ page }) => {
    let assignment: unknown;
    await page.route('**/api/leads/lead-one/collaboration', async (route) => {
      if (route.request().method() === 'POST') {
        assignment = route.request().postDataJSON();
        return route.fulfill({ json: { revision: 3 } });
      }
      return route.fulfill({ json: {
        lead: { id: 'lead-one', full_name: 'Example Lead', agent_user_id: null, revision: 2 },
        members: [{ user_id: 'agent-one', email: 'agent@example.test', team_name: 'Example Agent' }],
        notes: [{ id: 'note', content: 'Requested auto coverage', author_name: 'Agent', created_at: '2026-01-01T18:00:00Z' }],
        appointments: [{ id: 'event', subject: 'Review options', event_date: '2026-07-01', event_time: '10:00:00', status: 'scheduled' }],
      } });
    });
    await page.setViewportSize(viewport);
    await page.goto('/browser-tests/policy-workflow-harness.html');
    await page.getByRole('button', { name: 'Assign Example Lead' }).click();
    const dialog = page.getByRole('dialog', { name: 'Example Lead' });
    await expect(dialog.getByText('Requested auto coverage')).toBeVisible();
    await expect(dialog.getByText('Review options')).toBeVisible();
    await dialog.getByLabel('Assigned agent').selectOption('agent-one');
    await dialog.getByRole('button', { name: 'Assign', exact: true }).click();
    await expect(page.getByText('Assignment saved')).toBeVisible();
    expect(assignment).toEqual({ user_id: 'agent-one', revision: 2 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test(`records a partial no-answer check-in with follow-up at ${viewport.width}px`, async ({ page }) => {
    let saved: Record<string, unknown> | null = null;
    await page.route('**/api/tasks/policy-checkin**', async (route) => {
      if (route.request().method() === 'POST') {
        saved = route.request().postDataJSON() as Record<string, unknown>;
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { updated_at: '2026-01-01T00:00:00Z', items: [
        { id: 'item-one', checkpoint_date: '2026-06-01', purpose: 'Review household', status: 'open',
          policy: { carrier: 'Carrier A', line_of_business: 'Home', policy_number: 'P1' } },
        { id: 'item-two', checkpoint_date: '2026-06-01', purpose: 'Review vehicles', status: 'open',
          policy: { carrier: 'Carrier B', line_of_business: 'Auto', policy_number: 'P2' } },
      ] } });
    });
    await page.setViewportSize(viewport);
    await page.goto('/browser-tests/policy-workflow-harness.html');
    await page.getByRole('button', { name: 'Open check-in' }).click();
    const dialog = page.getByRole('dialog', { name: 'Policy check-in' });
    await expect(dialog.getByText('Review household')).toBeVisible();
    await dialog.getByLabel(/Carrier B/).uncheck();
    await dialog.getByLabel('Outcome').selectOption('no_answer');
    await dialog.getByLabel(/Follow-up/).fill('2030-01-02T09:00');
    await dialog.getByLabel('Notes').fill('Called; no answer');
    await dialog.getByRole('button', { name: 'Save check-in' }).click();
    await expect(page.getByText('Check-in saved')).toBeVisible();
    expect(saved).toMatchObject({ item_ids: ['item-one'], outcome: 'no_answer', notes: 'Called; no answer', follow_up_at: '2030-01-02T16:00:00.000Z' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
