import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const actor = '11111111-1111-4111-8111-111111111111';
const campaign = '22222222-2222-4222-8222-222222222222';
const lead = '33333333-3333-4333-8333-333333333333';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.agency_members(user_id uuid primary key);
    create table public.leads(id uuid primary key);
    create table public.clients(id uuid primary key);
    create table public.tasks(id uuid primary key default gen_random_uuid(),subject text,description text,
      due_date date,status text,priority text,related_type text,related_id uuid,assignee uuid);
    create table public.scheduled_messages(
      id uuid primary key default gen_random_uuid(),lead_id uuid,send_at timestamptz,channel text,
      subject text,body text,status text,agent_user_id uuid,gmail_connection_id uuid,
      approved_sender jsonb,approved_recipient text,sales_template jsonb,body_document jsonb,
      auto_send_enabled boolean
    );
  `);
  await db.query('insert into public.agency_members values ($1)', [actor]);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261220010000_email_campaign_drafts.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261220011000_campaign_preheaders.sql', import.meta.url), 'utf8'));
  await db.query(`insert into email_campaign_drafts(id,created_by,name,provider,classification)
    values ($1,$2,'Draft','gmail','transactional')`, [campaign, actor]);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261220020000_remove_instantly_campaign_provider.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261220030000_campaign_triggers_actions.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261220040000_campaign_account_recipients.sql', import.meta.url), 'utf8'));
});

afterEach(async () => { await db.close(); });

it('enrolls either a lead or an account once per campaign', async () => {
  const client = '44444444-4444-4444-8444-444444444444';
  await db.query('insert into public.leads values ($1)', [lead]);
  await db.query('insert into public.clients values ($1)', [client]);
  await db.query('insert into email_campaign_enrollments(campaign_id,lead_id) values ($1,$2)', [campaign, lead]);
  await db.query('insert into email_campaign_enrollments(campaign_id,client_id) values ($1,$2)', [campaign, client]);
  await expect(db.query('insert into email_campaign_enrollments(campaign_id,client_id) values ($1,$2)', [campaign, client]))
    .rejects.toMatchObject({ code: '23505' });
  await expect(db.query('insert into email_campaign_enrollments(campaign_id,lead_id,client_id) values ($1,$2,$3)', [campaign, lead, client]))
    .rejects.toMatchObject({ code: '23514' });
  await expect(db.query('insert into email_campaign_enrollments(campaign_id) values ($1)', [campaign]))
    .rejects.toMatchObject({ code: '23514' });
  expect((await db.query<{ count: number }>('select count(*)::int count from email_campaign_enrollments where campaign_id=$1', [campaign])).rows[0].count).toBe(2);
});

it('keeps campaign drafts private and service-only', async () => {
  const grants = (await db.query<{ role: string; privilege: boolean }>(`
    select role,has_table_privilege(role,'public.email_campaign_drafts','select') privilege
    from (values ('anon'),('authenticated'),('service_role')) roles(role)
  `)).rows;
  expect(grants).toEqual([
    { role: 'anon', privilege: false },
    { role: 'authenticated', privilege: false },
    { role: 'service_role', privilege: true },
  ]);
  const functionGrant = (await db.query<{ authenticated: boolean; service: boolean }>(`
    select has_function_privilege('authenticated','public.schedule_email_campaign(uuid,uuid,jsonb)','execute') authenticated,
      has_function_privilege('service_role','public.schedule_email_campaign(uuid,uuid,jsonb)','execute') service
  `)).rows[0];
  expect(functionGrant).toEqual({ authenticated: false, service: true });
});

it('does not accept an Instantly campaign provider', async () => {
  await expect(db.query(`insert into email_campaign_drafts(created_by,name,provider,classification)
    values ($1,'Blocked','instantly','marketing')`, [actor])).rejects.toMatchObject({ code: '23514' });
});

it('atomically schedules campaign rows and marks the draft scheduled', async () => {
  const rows = [{
    lead_id: lead, send_at: new Date().toISOString(), subject: 'Hello', body: 'Message',
    agent_user_id: actor, gmail_connection_id: '', approved_sender: {}, approved_recipient: 'lead@example.invalid',
    sales_template: null, email_provider: 'gmail', campaign_classification: 'transactional', body_document: null,
    preheader: 'Review this update',
  }];
  expect((await db.query('select public.schedule_email_campaign($1,$2,$3::jsonb)', [actor, campaign, JSON.stringify(rows)])).rows[0])
    .toMatchObject({ schedule_email_campaign: true });
  expect((await db.query<{ email_provider: string; campaign_classification: string; campaign_id: string; preheader: string }>(
    'select email_provider,campaign_classification,campaign_id::text campaign_id,preheader from scheduled_messages'
  )).rows).toEqual([{ email_provider: 'gmail', campaign_classification: 'transactional', campaign_id: campaign, preheader: 'Review this update' }]);
  expect((await db.query<{ status: string }>('select status from email_campaign_drafts where id=$1', [campaign])).rows[0].status)
    .toBe('scheduled');
  await expect(db.query('select public.schedule_email_campaign($1,$2,$3::jsonb)', [actor, campaign, JSON.stringify(rows)]))
    .rejects.toMatchObject({ code: 'PT409' });
});

it('stores campaign trigger, targeting, actions and stop-rule snapshots', async () => {
  await db.query(`update email_campaign_drafts set trigger_definition='{"type":"new_lead","value":""}',
    targeting_rules='[{"id":"r1","field":"status","operator":"equals","value":"new"}]',
    actions='[{"id":"a1","type":"email","day":0,"enabled":true,"subject":"Hello","body":"Body","preheader":"","template":{"id":"t1","revision":1}}]',
    stop_conditions='{"reply":true,"unsubscribe":true,"stage_change":true,"appointment":false}'
    where id=$1`, [campaign]);
  const row = (await db.query<{ trigger: string; rules: unknown[]; actions: unknown[]; stops: Record<string, boolean> }>(
    `select trigger_definition->>'type' trigger,targeting_rules rules,actions,stop_conditions stops from email_campaign_drafts where id=$1`, [campaign]
  )).rows[0];
  expect(row).toEqual(expect.objectContaining({ trigger: 'new_lead' }));
  expect(row.rules).toHaveLength(1);
  expect(row.actions).toHaveLength(1);
  expect(row.stops.appointment).toBe(false);
});
