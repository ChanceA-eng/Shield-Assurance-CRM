import { test, expect } from '@playwright/test';

const owner = '10000000-0000-4000-8000-000000000001';
const colleague = '20000000-0000-4000-8000-000000000002';
const eventId = '30000000-0000-4000-8000-000000000003';
const agents = [
  { user_id: owner, name: 'Alex Agent', avatar_url: null, color: '#087ca1', active: true },
  { user_id: colleague, name: 'Sam Support', avatar_url: null, color: '#7c3aed', active: true },
];

test.beforeEach(async ({ page }) => {
  await page.route('**/api/agency/time-zone', (route) => route.fulfill({ json: { time_zone: 'America/Phoenix' } }));
  await page.route('**/api/calendar/availability?**', (route) => route.fulfill({ json: { blocks: [], intervals: [], errors: [] } }));
  await page.route('**/api/calendar/team', (route) => route.fulfill({ json: { current_user_id: colleague, agents } }));
  await page.route('**/api/events/*/history', (route) => route.fulfill({ json: [
    { id: 1, actor_name: 'Alex Agent', note: 'Client requested a phone review.', action: 'appointment_edited', created_at: '2030-01-01T18:00:00Z' },
  ] }));
  await page.route('**/api/events?**', (route) => route.fulfill({ json: [
    { id: eventId, user_id: owner, subject: 'Coverage review', description: 'Review home coverage', event_date: '2030-01-15', event_time: '10:00',
      status: 'scheduled', all_day: false, duration_minutes: 30, meeting_type: 'phone', related_type: null, related_id: null,
      revision: 3, updated_at: '2030-01-01T18:00:00Z', time_zone: 'America/Phoenix' },
    { id: '40000000-0000-4000-8000-000000000004', user_id: colleague, subject: 'Renewal call', description: '',
      event_date: '2030-01-16', event_time: '11:00', status: 'scheduled', all_day: false, meeting_type: 'phone' },
  ] }));
});

test('shows only gray CRM unavailable periods and manages weekly repeats', async ({ page }) => {
  const saved: unknown[] = [];
  let blocks: unknown[] = [];
  await page.route('**/api/calendar/availability**', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      saved.push(body); blocks = [{ id: eventId, ...body }];
      return route.fulfill({ status: 201, json: { id: eventId } });
    }
    if (route.request().method() === 'DELETE') {
      saved.push(route.request().postDataJSON()); blocks = [];
      return route.fulfill({ json: { ok: true } });
    }
    const from = Date.parse(new URL(route.request().url()).searchParams.get('start')!);
    return route.fulfill({ json: { blocks, intervals: [
      { id: 'crm-busy', user_id: owner, start: new Date(from + 17 * 3600000).toISOString(), end: new Date(from + 18 * 3600000).toISOString(), source: 'crm' },
      { id: 'google-busy', user_id: colleague, start: new Date(from + 19 * 3600000).toISOString(), end: new Date(from + 20 * 3600000).toISOString(), source: 'google' },
    ] } });
  });
  await page.goto('/browser-tests/calendar-harness.html');
  const unavailable = page.locator('.crm-unavailable-event');
  await expect(unavailable).toHaveCount(1);
  await expect(unavailable).toContainText('Unavailable');
  await expect(unavailable).toHaveCSS('background-color', 'rgb(200, 206, 211)');
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(unavailable).toHaveCount(1);
  await page.getByRole('checkbox', { name: "Show Alex Agent's calendar" }).uncheck();
  await expect(unavailable).toHaveCount(0);
  await page.getByRole('button', { name: 'Set unavailable' }).click();
  const dialog = page.getByRole('dialog', { name: 'My unavailable time' });
  await dialog.getByLabel('Time zone').selectOption('America/New_York');
  await dialog.getByLabel('Start', { exact: true }).fill('2030-03-04T09:00');
  await dialog.getByLabel('End', { exact: true }).fill('2030-03-04T10:00');
  await dialog.getByLabel('Repeat weekly').check();
  await dialog.getByLabel('Repeat through (optional)').fill('2030-04-30');
  await dialog.getByRole('button', { name: 'Save unavailable time' }).click();
  await expect(dialog.getByText('America/New_York / Weekly through 2030-04-30')).toBeVisible();
  expect(saved[0]).toMatchObject({ start_local: '2030-03-04T09:00', end_local: '2030-03-04T10:00',
    time_zone: 'America/New_York', weekly: true, repeat_until: '2030-04-30' });
  page.once('dialog', (confirmation) => confirmation.accept());
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(dialog.getByText('No unavailable periods.')).toBeVisible();
  expect(saved[1]).toEqual({ id: eventId });
});

test('warns about Google conflicts and saves only after confirmation', async ({ page }) => {
  const changes: Array<Record<string, unknown>> = [];
  await page.route('**/api/events', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    changes.push(body);
    return body.confirm_google_conflict === true
      ? route.fulfill({ status: 201, json: { id: body.id, sync_status: 'not_required' } })
      : route.fulfill({ status: 409, json: { code: 'google_calendar_conflict', message: 'Google conflict' } });
  });
  await page.goto('/browser-tests/calendar-harness.html');
  await page.getByRole('button', { name: 'New Event' }).click();
  const editor = page.getByRole('dialog', { name: 'New Event' });
  await editor.getByLabel('Event title').fill('Test appointment');
  await editor.getByRole('button', { name: 'Save Event' }).click();
  let warning = page.getByRole('dialog', { name: 'Google Calendar conflict' });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Choose another time' }).click();
  await expect(editor.getByRole('alert')).toContainText('not saved');
  expect(changes).toHaveLength(1);
  await editor.getByRole('button', { name: 'Save Event' }).click();
  warning = page.getByRole('dialog', { name: 'Google Calendar conflict' });
  await warning.getByRole('button', { name: 'Book anyway' }).click();
  await expect(editor).toHaveCount(0);
  expect(changes).toHaveLength(3);
  expect(changes[2]).toMatchObject({ id: changes[1].id, confirm_google_conflict: true });
});

test('allows a Google conflict to be confirmed when rescheduling from a conversation', async ({ page }) => {
  const changes: Array<Record<string, unknown>> = [];
  await page.route('**/api/events', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    changes.push(body);
    return body.confirm_google_conflict === true
      ? route.fulfill({ json: { id: eventId } })
      : route.fulfill({ status: 409, json: { code: 'google_calendar_conflict', message: 'Google conflict' } });
  });
  await page.goto('/browser-tests/calendar-harness.html?conversation');
  await page.getByRole('button', { name: 'Appointments', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Appointments', exact: true });
  await popup.getByRole('button', { name: 'Reschedule', exact: true }).first().click();
  await popup.getByLabel('Appointment date and time', { exact: false }).fill('2030-01-17T11:00');
  await popup.getByRole('checkbox', { name: 'Email the contact after saving.' }).uncheck();
  await popup.getByLabel('Change note').fill('Client requested a different time.');
  await popup.getByRole('button', { name: 'Save reschedule' }).click();
  const warning = page.getByRole('dialog', { name: 'Google Calendar conflict' });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Book anyway' }).click();
  await expect(popup.getByRole('status')).toContainText('rescheduled');
  expect(changes).toHaveLength(2);
  expect(changes[1]).toMatchObject({ id: eventId, expected_revision: 3, confirm_google_conflict: true });
});

test('filters shared appointments by avatar and agent name, and persists the current agent color', async ({ page }) => {
  await page.goto('/browser-tests/calendar-harness.html?view=list');
  await expect(page.getByRole('heading', { name: 'Agency calendar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Coverage review', exact: true })).toBeVisible();
  const alex = page.getByRole('checkbox', { name: "Show Alex Agent's calendar" });
  await alex.uncheck();
  await expect(page.getByRole('button', { name: 'Coverage review', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search appointments' }).fill('Alex');
  await expect(page.getByRole('button', { name: 'Coverage review', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Renewal call', exact: true })).toHaveCount(0);
  const colors: unknown[] = [];
  await page.route('**/api/calendar/team', (route) => {
    if (route.request().method() === 'PATCH') {
      colors.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: { current_user_id: colleague, agents: agents.map((agent) => agent.user_id === colleague ? { ...agent, color: '#112233' } : agent) } });
  });
  await page.getByLabel('My calendar color').fill('#112233');
  await page.getByRole('button', { name: 'Save color' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'color was saved' })).toBeVisible();
  expect(colors).toEqual([{ color: '#112233' }]);
});

test('requires a note for another agent appointment edit and cancellation and displays its history', async ({ page }) => {
  const changes: Array<Record<string, unknown>> = [];
  await page.route('**/api/events', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    changes.push(body);
    return route.fulfill({ json: { id: eventId, user_id: owner, sync_status: 'not_required' } });
  });
  await page.goto('/browser-tests/calendar-harness.html?view=list');
  await page.getByRole('button', { name: 'Coverage review', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Event' });
  await expect(editor.getByText('Alex Agent / America/Phoenix')).toBeVisible();
  await expect(editor.getByText('Client requested a phone review.')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Update Event' })).toBeDisabled();
  await editor.getByLabel('Time (America/Phoenix)', { exact: true }).fill('11:00');
  await editor.getByLabel('Change note').fill('Client called while Alex was absent.');
  await editor.getByRole('button', { name: 'Update Event' }).click();
  await expect(editor).toHaveCount(0);
  expect(changes[0]).toMatchObject({ id: eventId, event_time: '11:00', expected_revision: 3,
    change_note: 'Client called while Alex was absent.' });
  expect(changes[0]).not.toHaveProperty('user_id');
  await page.getByRole('article').filter({ hasText: 'Coverage review' }).getByRole('button', { name: 'Cancel appointment', exact: true }).click();
  const cancellation = page.getByRole('dialog', { name: 'Cancel appointment' });
  await expect(cancellation.getByRole('button', { name: 'Confirm change' })).toBeDisabled();
  await cancellation.getByLabel('Change note').fill('Client requested cancellation.');
  await cancellation.getByRole('button', { name: 'Confirm change' }).click();
  await expect(cancellation).toHaveCount(0);
  expect(changes[1]).toMatchObject({ id: eventId, status: 'cancelled', change_note: 'Client requested cancellation.' });
});

test('keeps the modern calendar and agent sidebar usable on mobile and switches periods', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/browser-tests/calendar-harness.html');
  await expect(page.getByRole('complementary', { name: 'Calendar sidebar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Day', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('keeps the team sidebar visible while scrolling and offers all hours on demand', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('/browser-tests/calendar-harness.html');
  const sidebar = page.getByRole('complementary', { name: 'Calendar sidebar' });
  await expect(sidebar.getByRole('heading', { name: 'Team calendars' })).toBeVisible();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.locator('.fc-timegrid-slot[data-time="04:00:00"]')).toHaveCount(2);
  await expect(page.locator('.fc-timegrid-slot[data-time="03:30:00"]')).toHaveCount(0);
  await expect(page.locator('.fc-timegrid-slot[data-time="21:00:00"]')).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 500));
  const box = await sidebar.boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual(0);
  expect(box?.y).toBeLessThan(80);
  await page.getByRole('button', { name: 'Show all hours' }).click();
  await expect(page.locator('.fc-timegrid-slot[data-time="03:30:00"]')).toHaveCount(2);
  await expect(page.locator('.fc-timegrid-slot[data-time="21:00:00"]')).toHaveCount(2);
});

test('conversation reschedules and cancellations submit required notes and retain the draft on failure', async ({ page }) => {
  const changes: Array<Record<string, unknown>> = [];
  let reject = true;
  await page.route('**/api/events', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    changes.push(body);
    if (reject) {
      reject = false;
      return route.fulfill({ status: 409, json: { message: 'This appointment changed. Refresh before retrying.' } });
    }
    return route.fulfill({ json: { id: eventId } });
  });
  await page.goto('/browser-tests/calendar-harness.html?conversation');
  await page.getByRole('button', { name: 'Appointments', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Appointments', exact: true });
  await popup.getByRole('button', { name: 'Reschedule', exact: true }).first().click();
  await popup.getByLabel('Appointment date and time', { exact: false }).fill('2030-01-17T11:00');
  await popup.getByRole('checkbox', { name: 'Email the contact after saving.' }).uncheck();
  await popup.getByRole('button', { name: 'Save reschedule' }).click();
  expect(changes).toHaveLength(0);
  await popup.getByLabel('Change note').fill('Client requested a different time.');
  await popup.getByRole('button', { name: 'Save reschedule' }).click();
  await expect(popup.getByRole('alert')).toContainText('This appointment changed.');
  await expect(popup.getByLabel('Change note')).toHaveValue('Client requested a different time.');
  await popup.getByRole('button', { name: 'Save reschedule' }).click();
  await expect(popup.getByRole('status')).toContainText('rescheduled');
  expect(changes[1]).toMatchObject({ id: eventId, expected_revision: 3, change_note: 'Client requested a different time.' });
  await popup.getByRole('button', { name: 'Cancel appointment', exact: true }).first().click();
  await expect(popup.getByRole('button', { name: 'Confirm cancellation' })).toBeDisabled();
  await popup.getByLabel('Change note').fill('Client requested cancellation.');
  await popup.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(popup.getByRole('status')).toContainText('cancelled');
  expect(changes[2]).toMatchObject({ id: eventId, status: 'cancelled', change_note: 'Client requested cancellation.' });
});

test('limits due tasks to five rows and gives the calendar the main workspace', async ({ page }) => {
  const taskRequests: string[] = [];
  await page.route('**/api/tasks?**', (route) => {
    taskRequests.push(route.request().url());
    return route.fulfill({ json: Array.from({ length: 8 }, (_, index) => ({
      id: `task-${index}`, subject: `Due task ${index + 1}`, due_date: '2026-12-17T17:00:00Z',
    })) });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/browser-tests/calendar-harness.html?tasks');
  await page.getByText('Tasks due today or overdue', { exact: true }).click();
  const dueTasks = page.locator('details');
  await expect(dueTasks.getByRole('link', { name: /^Due task / })).toHaveCount(5);
  await expect(dueTasks.getByRole('link', { name: 'Open Tasks', exact: true })).toBeVisible();
  expect(taskRequests).toHaveLength(1);
  expect(new URL(taskRequests[0]).searchParams.get('limit')).toBe('5');
  const calendar = await page.locator('.crm-team-calendar .fc').boundingBox();
  const sidebar = await page.getByRole('complementary', { name: 'Calendar sidebar' }).boundingBox();
  expect(calendar?.height).toBeGreaterThanOrEqual(660);
  expect(calendar?.width).toBeGreaterThan(1100);
  expect(sidebar?.width).toBeLessThanOrEqual(220);
});
