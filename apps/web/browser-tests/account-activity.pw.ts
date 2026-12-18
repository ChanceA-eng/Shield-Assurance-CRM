import { test, expect } from '@playwright/test';

test('combines account records and messages in recent and full history', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/workspace')) {
      await route.fulfill({ json: {
        client: { id: '11111111-1111-4111-8111-111111111111', full_name: 'Synthetic account', created_at: '2026-01-01T00:00:00Z' },
        policies: [{ id: 'policy', carrier: 'Example carrier', policy_number: 'P1', created_at: '2026-03-01T00:00:00Z' }],
        events: [{ id: 'event', title: 'Coverage review', event_date: '2026-03-05', status: 'scheduled' }],
        activities: [{ id: 'activity', activity_type: 'note', title: 'Added note', occurred_at: '2026-03-02T00:00:00Z' }],
        leads: [], scheduledMessages: [], notifications: [], claims: [], endorsements: [], certificates: [], assets: [], tags: [],
      } });
    } else if (url.pathname === '/api/communication-log') {
      await route.fulfill({ json: [{ id: 'message', channel: 'email', direction: 'inbound', subject: 'Policy question',
        body: 'Please call me.\nSignature', sent_at: '2026-03-04T00:00:00Z' }] });
    } else if (url.pathname === '/api/agency/time-zone') {
      await route.fulfill({ json: { time_zone: 'America/Phoenix' } });
    } else if (url.pathname === '/api/agency/assignment') {
      await route.fulfill({ json: null });
    } else if (url.pathname === '/api/sales-templates') {
      await route.fulfill({ json: { templates: [], facts: {}, recommended: [] } });
    } else if (url.pathname === '/api/intelligence/dossier') {
      await route.fulfill({ status: 503, json: { message: 'Dossier unavailable in test.' } });
    } else if (url.pathname === '/api/workers-comp') {
      await route.fulfill({ json: { entries: [], record_name: 'Synthetic account', record_address: '' } });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  await page.goto('/browser-tests/account-activity-harness.html');
  await expect(page.getByText('Synthetic account').first()).toBeVisible();
  await expect(page.getByText('Received email: Policy question')).toBeVisible();
  await page.getByRole('button', { name: 'Full history' }).click();
  await expect(page.getByText('Coverage review', { exact: true })).toBeVisible();
  await expect(page.getByText('Received email: Policy question')).toBeVisible();
  await expect(page.getByText('Please call me.', { exact: true })).toBeVisible();
  await expect(page.getByText('Signature', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
