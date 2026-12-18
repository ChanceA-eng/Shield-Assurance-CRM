import { expect, test } from '@playwright/test';

const agent = '22222222-2222-4222-8222-222222222222';
const counts = {
  overdue: { renewals: 2, leads: 1, messages: 0, other: 0 },
  today: { renewals: 0, leads: 2, messages: 0, other: 0 },
  upcoming: { renewals: 0, leads: 0, messages: 1, other: 0 },
};
const overview = {
  leads: { active: 3, conversion: 0.5, scope: 'agency' },
  policies: { scope: 'agency', total_written_premium: 1000, written_premium_series: [{ month: 'Jan', premium: 100 }],
    renewals_30_days: 0, open_claims: 0 },
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/agency/time-zone', (route) => route.fulfill({ json: { time_zone: 'America/Phoenix' } }));
  await page.route('**/api/calendar/team', (route) => route.fulfill({ json: { current_user_id: agent, agents: [] } }));
  await page.route('**/api/events?**', (route) => route.fulfill({ json: [] }));
});

test('reveals dashboard sections together after initial requests settle', async ({ page }) => {
  let releaseOverview = (): void => {};
  let releaseMessages = (): void => {};
  const overviewGate = new Promise<void>((resolve) => { releaseOverview = resolve; });
  const messageGate = new Promise<void>((resolve) => { releaseMessages = resolve; });
  await page.route('**/api/dashboard**', async (route) => {
    const section = new URL(route.request().url()).searchParams.get('section');
    if (!section) { await overviewGate; return route.fulfill({ json: overview }); }
    if (section === 'radar-messages') {
      await messageGate;
      return route.fulfill({ json: { messages: { unread: 0, waiting: { status: 'known_minimum', count: 0 },
        uncertain: 0, channels: ['email', 'sms'], previews: [] } } });
    }
    return route.fulfill({ json: section === 'tasks' ? { tasks: null }
      : section === 'renewals' ? { renewals: [] }
        : section === 'radar-members' ? { isAdmin: false, members: [] } : { tasks: null } });
  });
  await page.goto('/browser-tests/dashboard-radar-harness.html');
  await expect(page.getByRole('status', { name: 'Loading dashboard' })).toBeVisible();
  await expect(page.getByText('My Focus Today', { exact: true })).toBeHidden();
  releaseOverview();
  await expect(page.getByRole('status', { name: 'Loading dashboard' })).toBeVisible();
  await expect(page.getByText('Active Leads', { exact: true })).toBeHidden();
  releaseMessages();
  await expect(page.getByRole('status', { name: 'Loading dashboard' })).toHaveCount(0);
  await expect(page.getByText('My Focus Today', { exact: true })).toBeVisible();
  await expect(page.getByText('Active Leads', { exact: true })).toBeVisible();
  await expect(page.locator('[data-dashboard-charts] svg.recharts-surface').first()).toBeVisible();
});

test('today appointments default to mine and offer the shared team calendar', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-03-08T08:30:00Z'));
  await page.route('**/api/agency/time-zone', (route) => route.fulfill({ json: { time_zone: 'America/Los_Angeles' } }));
  const other = '33333333-3333-4333-8333-333333333333';
  await page.route('**/api/calendar/team', (route) => route.fulfill({ json: { current_user_id: agent, agents: [
    { user_id: agent, name: 'My Agent', color: '#087ca1', active: true },
    { user_id: other, name: 'Other Agent', color: '#15803d', active: true },
  ] } }));
  let requestUrl = '';
  let added = false;
  await page.route('**/api/events?**', (route) => {
    requestUrl = route.request().url();
    return route.fulfill({ json: [
      { id: 'later', user_id: agent, subject: 'Policy review', event_time: '14:30:00', all_day: false },
      { id: 'other', user_id: other, subject: 'Team meeting', event_time: '08:00:00', all_day: false },
      { id: 'allday', user_id: agent, subject: 'Annual review', event_time: null, all_day: true },
      ...(added ? [{ id: 'new', user_id: agent, subject: 'New appointment', event_time: '16:00:00', all_day: false }] : []),
    ] });
  });
  await page.route('**/api/dashboard**', (route) => route.fulfill({ json: { ...overview } }));
  await page.goto('/browser-tests/dashboard-radar-harness.html');
  await expect(page.getByRole('heading', { name: 'Needs Your Attention' })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Needs Your Reply' })).toHaveCount(0);
  const card = page.locator('div').filter({ has: page.getByRole('heading', { name: "Today's Appointments" }) })
    .filter({ has: page.getByRole('group', { name: 'Appointment view' }) }).last();
  await expect(card.getByText('2 scheduled')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByText('Team meeting')).toHaveCount(0);
  await expect(card.getByText('All day')).toBeVisible();
  await expect(card.getByText('2:30 PM')).toBeVisible();
  await expect(card.locator('li').first()).toContainText('Annual review');
  await expect(card.getByRole('link', { name: /Policy review/ })).toHaveAttribute('href', '/scheduler?event=later');
  expect(new URL(requestUrl).searchParams.get('start')).toBe('2026-03-08');
  expect(new URL(requestUrl).searchParams.get('end')).toBe('2026-03-09');
  expect(new URL(requestUrl).searchParams.get('status')).toBe('scheduled');
  await card.getByRole('button', { name: 'Team' }).click();
  await expect(card.getByText('3 scheduled')).toBeVisible();
  await expect(card.getByText('Other Agent')).toBeVisible();
  await expect(card.getByText('Team meeting')).toBeVisible();
  added = true;
  await card.getByRole('button', { name: 'Refresh' }).click();
  await expect(card.getByText('New appointment')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const conversations = page.getByRole('region', { name: 'Conversations' });
  const appointments = page.getByRole('region', { name: "Today's Appointments" });
  const desktopConversation = await conversations.boundingBox(), desktopAppointment = await appointments.boundingBox();
  expect(desktopConversation && desktopAppointment && desktopAppointment.x >= desktopConversation.x + desktopConversation.width).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileConversation = await conversations.boundingBox(), mobileAppointment = await appointments.boundingBox();
  expect(mobileConversation && mobileAppointment && mobileAppointment.y >= mobileConversation.y + mobileConversation.height).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('appointment errors are visible and retryable', async ({ page }) => {
  let fail = true;
  await page.route('**/api/events?**', (route) => fail
    ? route.fulfill({ status: 503, json: { message: 'Calendar temporarily unavailable.' } })
    : route.fulfill({ json: [] }));
  await page.route('**/api/dashboard**', (route) => route.fulfill({ json: { ...overview } }));
  await page.goto('/browser-tests/dashboard-radar-harness.html');
  await expect(page.getByRole('alert')).toContainText('Calendar temporarily unavailable.');
  fail = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No personal appointments today.')).toBeVisible();
});

test('dashboard summary cards remain compact and usable on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/dashboard**', (route) => {
    const section = new URL(route.request().url()).searchParams.get('section');
    return route.fulfill({ json: section === 'tasks' ? { tasks: null } : section === 'renewals' ? { renewals: [] }
      : section === 'radar-members' ? { isAdmin: false, members: [] }
        : section === 'radar-tasks' ? { tasks: null } : section === 'radar-messages' ? { messages: null }
          : { ...overview, policies: { ...overview.policies, total_written_premium: 1234567, written_premium_series: [] } } });
  });
  await page.goto('/browser-tests/dashboard-radar-harness.html');
  const cards = ['Total Written Premium', 'Active Leads', 'Renewals (30 Days)', 'Open Claims'].map((label) =>
    page.getByRole('link').filter({ has: page.getByText(label, { exact: true }) }));
  for (const card of cards) await expect(card).toBeVisible();
  const boxes = await Promise.all(cards.map((card) => card.boundingBox()));
  expect(Math.abs(boxes[0]!.y - boxes[1]!.y)).toBeLessThan(2);
  expect(Math.abs(boxes[2]!.y - boxes[3]!.y)).toBeLessThan(2);
  expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x);
  expect(boxes[2]!.y).toBeGreaterThan(boxes[0]!.y);
  expect(boxes[0]!.height).toBeLessThan(118);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(cards[0]).toHaveAttribute('href', '/policies');
  await expect(cards[1]).toHaveAttribute('href', '/leads');
  await page.setViewportSize({ width: 320, height: 800 });
  for (const card of cards) {
    expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const desktop = await Promise.all(cards.map((card) => card.boundingBox()));
  expect(desktop.every((box) => Math.abs(box!.y - desktop[0]!.y) < 2)).toBe(true);
  expect(desktop[3]!.x).toBeGreaterThan(desktop[2]!.x);
});

test('personal radar links to scoped task categories and exact conversations on desktop and mobile', async ({ page }) => {
  const currentUser = '33333333-3333-4333-8333-333333333333';
  await page.route('**/api/calendar/team', (route) => route.fulfill({ json: {
    current_user_id: currentUser, agents: [{ user_id: agent, name: 'Example Agent', color: '#087ca1', active: true }],
  } }));
  await page.route('**/api/events?**', (route) => route.fulfill({ json: [
    { id: 'selected-agent-event', user_id: agent, subject: 'Agent appointment', event_time: '10:00:00', all_day: false },
  ] }));
  await page.route('**/api/dashboard**', (route) => {
    const url = new URL(route.request().url());
    const section = url.searchParams.get('section');
    if (section === 'tasks') return route.fulfill({ json: { tasks: { on_time: 2, overdue: 1, open: 1, completed: 2, unclassified: 0 } } });
    if (section === 'renewals') return route.fulfill({ json: { renewals: [] } });
    if (!section) return route.fulfill({ json: overview });
    return route.fulfill({ json: section === 'radar-members'
      ? { isAdmin: true, members: [{ id: agent, name: 'Example Agent' }] }
      : section === 'radar-tasks'
        ? { tasks: { counts, progress: { completedToday: 4, totalToday: 7, onTimeThisWeek: 4, timedThisWeek: 5 } } }
        : { messages: { unread: 1, waiting: { status: 'known_minimum', count: 1 }, uncertain: 1, channels: ['email', 'sms'],
          previews: [{ key: `lead:${agent}`, name: 'Example Client', snippet: 'Please call', timestamp: '2026-12-17T17:00:00Z', unread: true, replyStatus: 'waiting' }] } } });
  });

  await page.goto('/browser-tests/dashboard-radar-harness.html');
  await expect(page.getByText('4 of 7 tasks completed today')).toBeVisible();
  await expect(page.getByText('On-time this week: 80%')).toBeVisible();
  await expect(page.getByText('Includes open, unassigned tasks', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Overdue (3)' })).toBeVisible();
  await expect(page.getByText('Waiting 24h+: 1+')).toBeVisible();
  await expect(page.getByText('Reply status to verify: 1')).toBeVisible();
  await expect(page.getByText('No personal appointments today.')).toBeVisible();
  await page.getByLabel('Viewing agent').selectOption(agent);
  await expect(page.getByRole('button', { name: 'Selected agent' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Agent appointment')).toBeVisible();
  const leadLink = page.getByRole('link', { name: 'Lead work 1 →' });
  await expect(leadLink).toHaveAttribute('href', `/tasks?radarAgent=${agent}&radarBucket=overdue&radarCategory=leads`);
  await expect(page.getByRole('link', { name: /Example Client/ }))
    .toHaveAttribute('href', `/communication?conversation=lead%3A${agent}`);
  const cards = page.locator('section[aria-label="Personal workspace"] > div.grid > div');
  const charts = await page.locator('[data-dashboard-charts]').boundingBox();
  const left = await cards.nth(0).boundingBox(), right = await cards.nth(1).boundingBox();
  expect(left && right && right.x > left.x).toBeTruthy();
  expect(charts && left && left.y >= charts.y + charts.height).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileLeft = await cards.nth(0).boundingBox(), mobileRight = await cards.nth(1).boundingBox();
  expect(mobileLeft && mobileRight && mobileRight.y >= mobileLeft.y + mobileLeft.height).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a non-admin has no agent selector and can retry a failed queue', async ({ page }) => {
  let fail = true;
  await page.route('**/api/dashboard**', (route) => {
    const section = new URL(route.request().url()).searchParams.get('section');
    if (section === 'tasks') return route.fulfill({ json: { tasks: null } });
    if (section === 'renewals') return route.fulfill({ json: { renewals: [] } });
    if (!section) return route.fulfill({ json: overview });
    if (section === 'radar-members') return route.fulfill({ json: { isAdmin: false, members: [] } });
    if (section === 'radar-tasks') {
      return fail ? route.fulfill({ status: 503, json: { message: 'Task queue unavailable.' } })
        : route.fulfill({ json: { tasks: { counts, progress: { completedToday: 0, totalToday: 0, onTimeThisWeek: 0, timedThisWeek: 0 } } } });
    }
    return route.fulfill({ json: { messages: { unread: 0, waiting: { status: 'known_minimum', count: 0 }, uncertain: 0, channels: ['email', 'sms'], previews: [] } } });
  });
  await page.goto('/browser-tests/dashboard-radar-harness.html');
  await expect(page.getByLabel('Viewing agent')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Task queue unavailable.');
  await expect(page.getByText('No unread conversations.')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('0 of 0 tasks completed today')).toBeVisible();
  await expect(page.getByText('On-time this week: —')).toBeVisible();
});
