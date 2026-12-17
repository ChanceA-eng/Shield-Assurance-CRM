import { test as base, expect, type Browser, type BrowserContext, type BrowserContextOptions } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { PrismaClient } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

interface Account { id: string; email: string; password: string; context: BrowserContext }
const test = base.extend<{ account: Account; owner: Account; admin: SupabaseClient }>({
  admin: async ({ baseURL }, use) => {
    if (process.env.CRM_BROWSER_QA_ALLOWED !== '1') throw new Error('Disposable account QA requires explicit CRM_BROWSER_QA_ALLOWED=1.');
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Supabase service configuration required.');
    if (!['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)
      || !baseURL || !['localhost', '127.0.0.1', '::1'].includes(new URL(baseURL).hostname)) {
      throw new Error('Disposable account QA requires a local app and isolated local Supabase database.');
    }
    await use(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
  },
  account: async ({ browser, baseURL, storageState, admin }, use) => {
    await withAccount('agent', browser, baseURL, storageState, admin, use);
  },
  owner: async ({ browser, baseURL, storageState, admin }, use) => {
    await withAccount('owner', browser, baseURL, storageState, admin, use);
  },
});
async function withAccount(role: 'agent' | 'owner', browser: Browser,
  baseURL: string | undefined, storageState: BrowserContextOptions['storageState'],
  admin: SupabaseClient, use: (account: Account) => Promise<void>): Promise<void> {
  const email = `crm-account-qa-${randomUUID()}@example.invalid`;
  const password = `QA-${randomUUID()}!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: 'Account QA', crm_account_qa: true } });
  if (created.error || !created.data.user) throw new Error(`Disposable account creation failed: ${created.error?.code}: ${created.error?.message}`);
  const id = created.data.user.id;
  const context = await browser.newContext({ baseURL, storageState });
  let membershipCreated = false;
  try {
    const member = await admin.from('agency_members').insert({ user_id: id, email, role, active: true });
    if (member.error) throw new Error(member.error.message);
    membershipCreated = true;
    await signInContext(context, baseURL!, email, password);
    await use({ id, email, password, context });
  } finally {
    await context.close();
    for (const result of [
      await admin.from('account_email_changes').delete().or(`user_id.eq.${id},approved_by.eq.${id}`),
      await admin.from('agency_audit').delete().or(`actor_id.eq.${id},target_id.eq.${id}`),
    ]) if (result.error) throw new Error(`Disposable account dependency cleanup failed: ${result.error.message}`);
    if (membershipCreated && role === 'owner') await removeDisposableOwnerMembership(id, email);
    else if (membershipCreated) {
      const removedMembership = await admin.from('agency_members').delete().eq('user_id', id);
      if (removedMembership.error) throw new Error(`Disposable account membership cleanup failed: ${removedMembership.error.message}`);
    }
    const removed = await admin.auth.admin.deleteUser(id);
    if (removed.error) throw new Error(`Disposable account cleanup failed: ${id}: ${removed.error.message}`);
  }
}
async function removeDisposableOwnerMembership(id: string, email: string): Promise<void> {
  const databaseUrl = process.env.DIRECT_URL;
  if (process.env.CRM_LOCAL_SUPABASE_QA_DATABASE !== '1' || !databaseUrl) {
    throw new Error('Owner account cleanup requires explicit access to the isolated local database.');
  }
  const database = new URL(databaseUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(database.hostname)
    || !['54322', '55422'].includes(database.port) || database.pathname !== '/postgres'
    || !['postgres:', 'postgresql:'].includes(database.protocol)) {
    throw new Error('Owner account cleanup only supports the isolated local PostgreSQL database.');
  }
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`lock table public.agency_members in access exclusive mode`;
      const triggers = await tx.$queryRaw<Array<{ enabled: string }>>`
        select t.tgenabled::text as enabled from pg_trigger t
        where t.tgrelid='public.agency_members'::regclass
          and t.tgname='protect_agency_owner_access' and not t.tgisinternal`;
      if (triggers.length !== 1 || triggers[0].enabled !== 'O') {
        throw new Error('Owner protection is not enabled as expected; refusing cleanup.');
      }
      await tx.$executeRaw`alter table public.agency_members disable trigger protect_agency_owner_access`;
      const removed = await tx.$executeRaw`delete from public.agency_members m where m.user_id=${id}::uuid
        and m.email=${email} and m.role='owner'
        and exists(select 1 from auth.users u where u.id=m.user_id and u.email=${email}
          and u.raw_user_meta_data->>'crm_account_qa'='true')`;
      if (removed !== 1) throw new Error('The exact disposable owner membership could not be verified.');
      await tx.$executeRaw`alter table public.agency_members enable trigger protect_agency_owner_access`;
    });
  } finally { await prisma.$disconnect(); }
}
async function signInContext(context: BrowserContext, baseURL: string, email: string, password: string): Promise<void> {
    const cookies: Array<{ name: string; value: string }> = [];
    const auth = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { cookies: {
      getAll: () => cookies,
      setAll: (values) => { for (const value of values) { const i = cookies.findIndex((cookie) => cookie.name === value.name); if (i >= 0) cookies.splice(i, 1); cookies.push({ name: value.name, value: value.value }); } },
    } });
    const signed = await auth.auth.signInWithPassword({ email, password });
    if (signed.error) throw new Error('Disposable sign-in failed.');
    await context.addCookies(cookies.map((cookie) => ({ ...cookie, domain: new URL(baseURL).hostname, path: '/', httpOnly: false, secure: baseURL.startsWith('https:'), sameSite: 'Lax' })));
}
test.setTimeout(90000);

test('personal signature starts from the agency design and saves without changing it', async ({ account }) => {
  const page = await account.context.newPage();
  const base = { color: '#263238', background: '#ffffff', padding: 0, border: 0, radius: 0, align: 'left' };
  const signatureRows = [{ id: 'agency-row', background: '#ffffff', columns: [[
    { ...base, id: 'body', type: 'body' },
    { ...base, id: 'text', type: 'text', document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Agency contact' }] }] } },
  ]] }];
  let saved: { signature: string; signatureRows: typeof signatureRows; signatureDocument: unknown } | null = null;
  await page.route('**/api/account/signature-settings?source=fields', (route) => route.fulfill({ json: {
    fields: { agent_name: 'Signed-in Agent', agent_role: 'Advisor', agency_name: 'Agency', agent_email: 'agent@example.invalid', agent_phone: '555' },
  } }));
  await page.route('**/api/account/signature-settings?source=agency', (route) => route.fulfill({ json: { signature: '{{agent_name}}', signatureRows } }));
  await page.route('**/api/account', async (route) => {
    if (route.request().method() === 'PATCH') {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { message: 'Your signature was saved.' } });
    }
    if (saved) return route.fulfill({ json: { signature: saved.signature, signatureRows: saved.signatureRows, signatureDocument: saved.signatureDocument } });
    return route.continue();
  });
  await page.goto('/account?tab=signature');
  const canvas = page.getByLabel('Editable email canvas');
  await expect(canvas.getByText('{{agent_name}}', { exact: true })).toBeVisible();
  await expect(canvas.getByText('Agency contact')).toBeVisible();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = page.frameLocator('iframe[title="Email design preview"]');
  await expect(preview.getByText('Signed-in Agent', { exact: true })).toBeVisible();
  await expect(preview.getByText('{{agent_name}}', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit email' }).click();
  await canvas.getByText('{{agent_name}}', { exact: true }).click();
  const editor = canvas.getByRole('textbox', { name: 'Text', exact: true });
  await editor.press('Control+a');
  await canvas.getByLabel('Text font').selectOption({ label: 'Georgia' });
  await expect(editor.locator('span')).toHaveCSS('font-family', 'Georgia');
  await editor.evaluate((element) => {
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', 'Pasted name');
    clipboard.setData('text/html', '<span style="font-family:Unsupported">Pasted name</span>');
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));
  });
  await expect(editor).toContainText('Pasted name');
  await expect(canvas.getByText('Pasted as plain text. Use the toolbar to format it.')).toBeVisible();
  await canvas.getByRole('toolbar', { name: 'text tools' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Save my signature' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Your signature was saved.' })).toBeVisible();
  expect(saved).toMatchObject({ signature: 'Agency contact', signatureRows: [{ columns: [[{ id: 'text', type: 'text' }]] }] });
});

test('invitation without a session gives a next step', async ({ page }) => {
  await page.goto('/auth/accept');
  await expect(page.getByRole('alert').filter({ hasText: 'This invitation could not be verified.' }))
    .toHaveText('This invitation could not be verified. Ask your administrator for a new invitation.');
});

test('account connections load in Integrations and retain their state across tabs', async ({ account }) => {
  const page = await account.context.newPage();
  let calendarReads = 0, gmailReads = 0;
  await page.route('**/api/google-calendar', (route) => { calendarReads++; return route.fulfill({ json: { connection: null } }); });
  await page.route('**/api/gmail', (route) => { gmailReads++; return route.fulfill({ json: { connection: null, review: [] } }); });
  await page.goto('/account?tab=profile');
  await page.getByRole('tab', { name: 'Integrations' }).click();
  await expect.poll(() => calendarReads > 0 && gmailReads > 0).toBe(true);
  await expect(page.getByRole('button', { name: 'Connect Google Calendar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect Gmail', exact: true })).toBeVisible();
  const readsAfterLoading = [calendarReads, gmailReads];
  await page.getByRole('tab', { name: 'Profile' }).click();
  await page.getByRole('tab', { name: 'Integrations' }).click();
  expect([calendarReads, gmailReads]).toEqual(readsAfterLoading);
});

test('shared agent account loads Gmail status without a runtime error', async ({ account }) => {
  test.skip(process.env.CRM_MULTI_AGENT_ENABLED !== 'true', 'Shared account mode is enabled only for the agency browser pass.');
  const page = await account.context.newPage();
  await page.route('**/api/gmail', (route) => route.fulfill({ json: { connection: null, review: [] } }));
  await page.goto('/account?tab=integrations');
  await expect(page.getByRole('heading', { name: 'My agent account & Gmail', exact: true })).toBeVisible();
  await expect(page.getByText('No Gmail mailbox connected.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect Gmail', exact: true })).toBeVisible();
});

test('account tabs use the server-loaded profile without a duplicate initial request', async ({ account }) => {
  const page = await account.context.newPage();
  let reads = 0;
  await page.route('**/api/account', async (route) => {
    reads++;
    await route.continue();
  });
  await page.goto('/account?tab=profile');
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Account QA');
  await page.getByRole('button', { name: 'Sign-in and security' }).click();
  await page.getByRole('dialog', { name: 'Sign-in and security' }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: 'Signature', exact: true }).click();
  await page.getByRole('tab', { name: 'Profile' }).click();
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Account QA');
  expect(reads).toBe(0);
});

test('profile renders its server-loaded fields without waiting for a client request', async ({ account }) => {
  const page = await account.context.newPage();
  await page.goto('/account');
  await expect(page.getByLabel('Sign-in email', { exact: true })).toHaveValue(account.email);
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Account QA');
  await expect(page.getByRole('button', { name: 'Save my profile' })).toBeEnabled();
});

test('real own-Gmail and task metrics APIs remain available without connecting or sending', async ({ account }) => {
  const gmail = await account.context.request.get('/api/gmail');
  expect(gmail.status(), await gmail.text()).toBe(200);
  expect(await gmail.json()).toMatchObject({ connection: null });
  const metrics = await account.context.request.get('/api/metrics/tasks');
  expect(metrics.status(), await metrics.text()).toBe(200);
  const data: Record<string, unknown> = await metrics.json();
  for (const key of ['on_time', 'overdue', 'unclassified']) {
    expect(Number.isInteger(data[key])).toBe(true);
    expect(Number(data[key])).toBeGreaterThanOrEqual(0);
  }
});

test('real account tabs retain drafts, persist profile and personal signature, and fit mobile', async ({ account }) => {
  const page = await account.context.newPage();
  await page.route('**/api/account/signature-settings?source=agency', (route) => route.fulfill({ json: {
    signature: '{{agent_name}}',
    signatureRows: [{
      id: 'agency-row', background: '#ffffff', columns: [[{
        id: 'body', type: 'body', color: '#263238', background: '#ffffff',
        padding: 0, border: 0, radius: 0, align: 'left',
      }]],
    }],
  } }));
  await page.goto('/account');
  await page.getByRole('tab', { name: 'Signature', exact: true }).click();
  await page.getByLabel('Signature text', { exact: true }).fill('QA unsaved signature');
  await page.getByRole('tab', { name: 'Profile', exact: true }).click();
  await page.getByLabel('Display name', { exact: true }).fill('QA updated name');
  await page.getByRole('button', { name: 'Sign-in and security' }).click();
  await expect(page.getByRole('heading', { name: 'Sign-in email', exact: true })).toBeVisible();
  await page.getByRole('dialog', { name: 'Sign-in and security' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('QA updated name');
  await page.getByRole('button', { name: 'Save my profile', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Your account was saved.', { timeout: 15000 });
  await page.getByRole('button', { name: 'Account menu', exact: true }).click();
  await expect(page.getByText('QA updated name', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Account menu', exact: true }).click();
  await page.getByRole('tab', { name: 'Signature', exact: true }).click();
  await expect(page.getByLabel('Signature text', { exact: true })).toHaveValue('QA unsaved signature');
  const gmail = await account.context.request.get('/api/gmail');
  expect(gmail.status(), await gmail.text()).toBe(200);
  await page.getByLabel('Signature text', { exact: true }).fill('QA agent\nShield Assurance');
  const saving = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/account' && request.method() === 'PATCH');
  await page.getByRole('button', { name: 'Save my signature', exact: true }).click();
  expect((await saving).postDataJSON()).toMatchObject({ signature: 'QA agent\nShield Assurance', signatureDocument: { type: 'doc' } });
  await expect(page.getByRole('status').filter({ hasText: 'Your signature was saved.' })).toBeVisible();
  expect(await (await account.context.request.get('/api/account')).json()).toMatchObject({ signature: 'QA agent\nShield Assurance' });
  await page.reload();
  await expect(page.getByLabel('Signature text', { exact: true })).toHaveValue(/QA agent\nShield Assurance/, { timeout: 15000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Save my signature', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('tab', { name: 'Signature', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Profile', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('personal Gmail retains connected status on refresh failure and offers send-only reconnection', async ({ account }) => {
  test.skip(process.env.CRM_MULTI_AGENT_ENABLED === 'true', 'Send-only account mode requires the shared agency mode to be disabled.');
  const page = await account.context.newPage();
  let failure = false, status = 'connected';
  await page.route('**/api/gmail', (route) => route.fulfill(failure
    ? { status: 503, json: { message: 'Connection status temporarily unavailable.' } }
    : { json: { connection: { email: 'qa@example.invalid', sync_enabled: false, status, last_error: null }, review: [], default_provider: 'resend' } }));
  await page.goto('/account?tab=integrations');
  await expect(page.getByText('qa@example.invalid', { exact: true })).toBeVisible();
  failure = true;
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'temporarily unavailable' })).toBeVisible();
  await expect(page.getByText('qa@example.invalid', { exact: true })).toBeVisible();
  await expect(page.getByText('Gmail status unavailable.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect Gmail', exact: true })).toHaveCount(0);
  failure = false; status = 'reconnect';
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reconnect Gmail', exact: true })).toBeVisible();
});

test('real password change requires the old password and persists a usable new password', async ({ account }) => {
  const endpoint = '/api/account/password';
  const next = `New-${randomUUID()}!`;
  expect((await account.context.request.post(endpoint, { data: { current_password: 'wrong-password', password: next, confirm_password: next } })).status()).toBe(403);
  expect((await account.context.request.post(endpoint, { data: { current_password: account.password, password: next, confirm_password: 'mismatch' } })).status()).toBe(400);
  const changed = await account.context.request.post(endpoint, { data: { current_password: account.password, password: next, confirm_password: next } });
  expect(changed.status(), await changed.text()).toBe(200);
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  expect((await anon.auth.signInWithPassword({ email: account.email, password: account.password })).error).not.toBeNull();
  expect((await anon.auth.signInWithPassword({ email: account.email, password: next })).error).toBeNull();
  await anon.auth.signOut();
});

test('agent email changes require owner approval and both independent proofs before provider identity changes', async ({ account, owner, admin, baseURL }, testInfo) => {
  const next = `crm-account-changed-${randomUUID()}@example.invalid`;
  const changed = await account.context.request.post('/api/account/email', { data: { action: 'request', email: next, current_password: account.password } });
  expect(changed.status(), await changed.text()).toBe(200);
  const row = await admin.from('account_email_changes').select('id,status').eq('user_id', account.id).single();
  expect(row.data?.status).toBe('pending');
  const bypass = await admin.auth.admin.updateUserById(account.id, { email: next, email_confirm: true });
  expect(bypass.error).not.toBeNull();
  expect((await account.context.request.post('/api/settings/account-email', { data: { id: row.data!.id, approve: true } })).status()).toBe(403);
  const queue = await owner.context.request.get('/api/settings/account-email');
  expect(queue.status()).toBe(200);
  const ownerPage = await owner.context.newPage();
  await ownerPage.goto('/settings?tab=team');
  await ownerPage.addStyleTag({ content: 'nextjs-portal { display: none; }' });
  await ownerPage.setViewportSize({ width: 320, height: 844 });
  expect(await ownerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(ownerPage.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
  await ownerPage.screenshot({ path: testInfo.outputPath('team-roster-mobile-320.png') });
  await ownerPage.getByRole('button', { name: 'Add member', exact: true }).click();
  const inviteDialog = ownerPage.getByRole('dialog', { name: 'Add team member', exact: true });
  await expect(inviteDialog).toBeVisible();
  expect(await inviteDialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(inviteDialog.getByRole('button', { name: 'Review access', exact: true })).toBeVisible();
  await ownerPage.screenshot({ path: testInfo.outputPath('team-invite-mobile-320.png') });
  await inviteDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(inviteDialog).toHaveCount(0);
  await ownerPage.getByRole('button', { name: 'Profile', exact: true }).first().click();
  const profileDialog = ownerPage.getByRole('dialog', { name: 'Member profile', exact: true });
  await expect(profileDialog).toBeVisible();
  expect(await profileDialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(profileDialog.getByRole('button', { name: 'Activity', exact: true })).toBeVisible();
  await ownerPage.screenshot({ path: testInfo.outputPath('team-profile-mobile-320.png') });
  await ownerPage.keyboard.press('Escape');
  await expect(profileDialog).toHaveCount(0);
  await ownerPage.setViewportSize({ width: 1440, height: 900 });
  const approvalRow = ownerPage.getByText(`${account.email} \u2192 ${next}`, { exact: true }).locator('..');
  await expect(approvalRow).toBeVisible();
  const approvalButton = approvalRow.getByRole('button', { name: 'Approve', exact: true });
  await expect(approvalButton).toBeEnabled();
  const approvalResponse = ownerPage.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/settings/account-email' && response.request().method() === 'POST', { timeout: 15000 });
  await approvalButton.click();
  const response = await approvalResponse;
  expect(response.status(), await response.text()).toBe(200);
  await expect(ownerPage.getByRole('status').filter({ hasText: 'Approved.' })).toBeVisible();
  const tokens = [randomBytes(32).toString('hex'), randomBytes(32).toString('hex')];
  const hash = (token: string): string => createHash('sha256').update(token).digest('hex');
  const seeded = await admin.from('account_email_changes').update({ old_token_hash: hash(tokens[0]), new_token_hash: hash(tokens[1]) }).eq('id', row.data!.id);
  expect(seeded.error).toBeNull();
  const confirm = (token: string) => account.context.request.post('/api/auth/confirm', { data: { type: 'email_change', token_hash: token } });
  expect((await confirm(tokens[0])).status()).toBe(200);
  expect((await admin.auth.admin.getUserById(account.id)).data.user?.email).toBe(account.email);
  expect((await confirm(tokens[0])).status()).toBe(400);
  const finished = await confirm(tokens[1]);
  expect(finished.status(), await finished.text()).toBe(200);
  expect((await admin.auth.admin.getUserById(account.id)).data.user?.email).toBe(next);
  expect((await admin.from('agency_members').select('email,role').eq('user_id', account.id).single()).data).toEqual({ email: next, role: 'agent' });
  expect((await admin.from('account_email_changes').select('status').eq('id', row.data!.id).single()).data?.status).toBe('completed');
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  expect((await anon.auth.signInWithPassword({ email: next, password: account.password })).error).toBeNull();
  await anon.auth.signOut({ scope: 'local' });
  await signInContext(account.context, baseURL!, next, account.password);
  for (const [actor, role] of [[account, 'admin'], [owner, 'owner']] as const) {
    if (role === 'admin') expect((await admin.from('agency_members').update({ role }).eq('user_id', actor.id)).error).toBeNull();
    const request = await actor.context.request.post('/api/account/email', { data: {
      action: 'request', email: `crm-selfchange-${randomUUID()}@example.invalid`, current_password: actor.password,
    } });
    expect(request.status(), await request.text()).toBe(200);
    const saved = await admin.from('account_email_changes').select('status,approved_by').eq('user_id', actor.id).eq('status', 'approved').single();
    expect(saved.data).toEqual({ status: 'approved', approved_by: actor.id });
    expect((await actor.context.request.post('/api/account/email', { data: { action: 'cancel', current_password: actor.password } })).status()).toBe(200);
  }
});

test('password recovery requires explicit confirmation, creates a bound session and saves the new password', async ({ account, admin, browser, baseURL, storageState }) => {
  const generated = await admin.auth.admin.generateLink({ type: 'recovery', email: account.email });
  expect(generated.error).toBeNull();
  const context = await browser.newContext({ baseURL, storageState });
  try {
    const page = await context.newPage();
    await page.goto(`/auth/confirm#type=recovery&token_hash=${generated.data.properties!.hashed_token}`);
    expect(await context.cookies()).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: 'crm_recovery' })]));
    await page.getByRole('button', { name: 'Confirm and continue', exact: true }).click();
    await expect(page).toHaveURL(/\/auth\/recovery$/, { timeout: 15000 });
    expect((await context.cookies()).find((cookie) => cookie.name === 'crm_recovery')?.httpOnly).toBe(true);
    const password = `Reset-${randomUUID()}`;
    await page.getByLabel('New password', { exact: true }).fill(password);
    await page.getByLabel('Confirm new password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Save new password', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Password changed', { timeout: 15000 });
    expect((await context.cookies()).some((cookie) => cookie.name === 'crm_recovery')).toBe(false);
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await anon.auth.signInWithPassword({ email: account.email, password })).error).toBeNull();
    await anon.auth.signOut();
  } finally { await context.close(); }
});

test('forgot password keeps email visible, and account mutations reject cross-site JSON', async ({ browser, baseURL, storageState, account }) => {
  const context = await browser.newContext({ baseURL, storageState });
  try {
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByRole('button', { name: 'Forgot password?', exact: true }).click();
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send reset link', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to sign in', exact: true }).click();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    expect((await account.context.request.patch('/api/account', { headers: { Origin: 'https://other.invalid' }, data: { signature: 'unwanted' } })).status()).toBe(403);
  } finally { await context.close(); }
});
