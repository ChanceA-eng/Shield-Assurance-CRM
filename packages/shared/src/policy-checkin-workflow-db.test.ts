import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const account = '11111111-1111-4111-8111-111111111111';
const policy = '22222222-2222-4222-8222-222222222222';
const otherPolicy = '33333333-3333-4333-8333-333333333333';
const actor = '44444444-4444-4444-8444-444444444444';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.agency_members(user_id uuid primary key,email text,active boolean);
    create table public.agency_audit(actor_id uuid,action text,details jsonb);
    create function public.team_dispatch_allowed(uuid,text) returns boolean language sql as $$ select true $$;
    create function public.team_has_permission(uuid,text,text) returns boolean language sql as $$
      select not ($2='accounts.view' and $3='agency')
    $$;
    create table public.clients(id uuid primary key,full_name text,agent_user_id uuid,csr_user_id uuid);
    create table public.leads(id uuid primary key,archived_at timestamptz);
    create table public.policies(id uuid primary key,client_id uuid,account_id uuid,effective_date date,
      renewal_date date,expiration_date date,status text);
    create table public.renewal_reviews(policy_id uuid,renewal_term date,status text);
    create table public.tasks(id uuid primary key default gen_random_uuid(),subject text,description text,status text,
      priority text,kind text,related_type text,related_id uuid,account_id uuid,assignee text,action_category text,
      due_date timestamptz,updated_at timestamptz not null default clock_timestamp(),updated_by text,created_by_user_id uuid,
      renewal_policy_id uuid,renewal_term date,renewal_canonical boolean default false);
    create view public.active_workspace_tasks as select * from public.tasks;
    create table public.client_activities(client_id uuid,activity_type text,title text,body text,metadata jsonb,occurred_at timestamptz);
    create function public.prepare_test_task() returns trigger language plpgsql as $$
      begin new.updated_at:=clock_timestamp(); return new; end $$;
    create trigger prepare_test_task before update on public.tasks for each row execute function public.prepare_test_task();
  `);
  await db.query(`insert into public.agency_members values ($1,'agent@example.test',true)`, [actor]);
  await db.query(`insert into public.clients(id,full_name,agent_user_id) values ($1,'Example Account',$2)`, [account, actor]);
  await db.query(`insert into public.policies values
    ($1,$3,$3,'2026-01-01','2026-07-01','2026-07-01','active'),
    ($2,$3,$3,'2026-01-01','2026-07-01','2026-07-01','active')`, [policy, otherPolicy, account]);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261216210000_policy_checkin_workflow.sql', import.meta.url), 'utf8'));
});
afterEach(async () => { await db.close(); });

async function queue(policyId: string, key: string): Promise<void> {
  await db.query('update public.policy_checkin_settings set enabled=true where id=1');
  await db.query(`select public.queue_policy_checkins($1,$2,'2026-01-01','2026-07-01','2026-05-17',$3::jsonb,1)`,
    [account, policyId, JSON.stringify([{ key, purpose: 'Review changes', date: '2026-05-17', due_at: '2026-05-17T16:00:00Z' }])]);
}

it('keeps one open task per account and is idempotent for each policy term and checkpoint', async () => {
  await queue(policy, '45-day');
  await queue(policy, '45-day');
  await queue(otherPolicy, '45-day');
  const { rows } = await db.query<{ tasks: number; items: number; assignee: string }>(`
    select (select count(*)::int from public.tasks) tasks,(select count(*)::int from public.policy_checkin_items) items,
      (select assignee from public.tasks limit 1) assignee`);
  expect(rows[0]).toEqual({ tasks: 1, items: 2, assignee: 'agent@example.test' });
});

it('stops resolved renewal check-ins without closing other policies or recording contact', async () => {
  await queue(policy, '45-day');
  await queue(otherPolicy, '45-day');
  await db.query(`insert into public.renewal_reviews values ($1,'2026-07-01','retained')`, [policy]);
  const task = (await db.query<{ id: string; updated_at: Date }>('select id,updated_at from public.tasks')).rows[0];
  const item = (await db.query<{ id: string }>('select id from public.policy_checkin_items where policy_id=$1', [policy])).rows[0];
  await expect(db.query('select public.record_policy_checkin($1,$2,$3,$4,$5,$6,$7)',
    [task.id, actor, task.updated_at, [item.id], 'completed', 'Called', null])).rejects.toMatchObject({ code: '40001' });
  await db.query(`select public.reconcile_policy_checkin($1,'2026-05-17')`, [account]);
  const items = (await db.query<{ policy_id: string; status: string }>(
    'select policy_id,status from public.policy_checkin_items order by policy_id')).rows;
  expect(items).toEqual([{ policy_id: policy, status: 'superseded' }, { policy_id: otherPolicy, status: 'open' }]);
  await queue(policy, '20-day');
  expect((await db.query<{ count: number }>('select count(*)::int count from public.policy_checkin_items')).rows[0].count).toBe(2);
  expect((await db.query<{ count: number }>('select count(*)::int count from public.policy_checkin_attempts')).rows[0].count).toBe(0);
});

it('coordinates existing and newly created renewal tasks and restores their wording when disabled', async () => {
  const original = 'Review coverage, remarket if needed, and confirm renewal with the client.';
  await db.query(`insert into public.tasks(subject,description,status,renewal_policy_id,renewal_term,renewal_canonical)
    values ('Renewal',$1,'open',$2,'2026-07-01',true)`, [original, policy]);
  await queue(policy, '45-day');
  const description = async (id: string) => (await db.query<{ description: string }>(
    'select description from public.tasks where renewal_policy_id=$1', [id])).rows[0].description;
  expect(await description(policy)).toContain('Check policy check-in history before client contact.');
  await queue(otherPolicy, '45-day');
  await db.query(`insert into public.tasks(subject,description,status,renewal_policy_id,renewal_term,renewal_canonical)
    values ('Renewal',$1,'open',$2,'2026-07-01',true)`, [original, otherPolicy]);
  expect(await description(otherPolicy)).toContain('Check policy check-in history before client contact.');
  await db.query(`select public.save_policy_checkin_settings($1,1,false,'[]','[]')`, [actor]);
  expect(await description(policy)).toBe(original);
  expect(await description(otherPolicy)).toBe(original);
});

it('requires notes, protects direct completion and preserves policy-specific progress', async () => {
  await queue(policy, '45-day');
  await queue(otherPolicy, '45-day');
  const task = (await db.query<{ id: string; updated_at: Date }>('select id,updated_at from public.tasks')).rows[0];
  const items = (await db.query<{ id: string }>('select id from public.policy_checkin_items order by policy_id')).rows;
  const record = (ids: string[], outcome: string, notes: string, updated: Date, followUp: Date | null = null) =>
    db.query('select public.record_policy_checkin($1,$2,$3,$4,$5,$6,$7)',
      [task.id, actor, updated, ids, outcome, notes, followUp]);
  await expect(db.query(`update public.tasks set status='completed' where id=$1`, [task.id])).rejects.toMatchObject({ code: '23514' });
  await expect(record([items[0].id], 'completed', ' ', task.updated_at)).rejects.toMatchObject({ code: '22023' });
  await record([items[0].id], 'completed', 'Reviewed exposure changes', task.updated_at);
  const current = (await db.query<{ status: string; updated_at: Date }>('select status,updated_at from public.tasks')).rows[0];
  expect(current.status).toBe('open');
  await expect(record([items[1].id], 'completed', 'Review', task.updated_at)).rejects.toMatchObject({ code: '40001' });
  await record([items[1].id], 'no_answer', 'Called without an answer', current.updated_at, new Date(Date.now() + 86400000));
  const followUp = (await db.query<{ status: string; updated_at: Date }>('select status,updated_at from public.tasks')).rows[0];
  expect(followUp.status).toBe('open');
  await record([items[1].id], 'completed', 'Reached client', followUp.updated_at);
  const completed = (await db.query<{ status: string; updated_at: Date }>('select status,updated_at from public.tasks')).rows[0];
  expect(completed.status).toBe('completed');
  expect((await db.query<{ count: number }>('select count(*)::int as count from public.client_activities')).rows[0].count).toBe(3);
  await db.query('select public.reopen_policy_checkin($1,$2,$3)', [task.id, actor, completed.updated_at]);
  const reopened = (await db.query<{ status: string; updated_at: Date }>('select status,updated_at from public.tasks')).rows[0];
  expect(reopened.status).toBe('open');
  expect((await db.query<{ status: string }>('select status from public.policy_checkin_items order by policy_id')).rows)
    .toEqual([{ status: 'completed' }, { status: 'open' }]);
  await expect(db.query(`update public.tasks set status='completed' where id=$1`, [task.id])).rejects.toMatchObject({ code: '23514' });
  await record([items[1].id], 'completed', 'Reviewed again', reopened.updated_at);
});

it('supersedes changed terms without claiming client contact and preserves other policy work', async () => {
  await queue(policy, '45-day');
  await queue(otherPolicy, '45-day');
  await db.query(`update public.policies set status='cancelled' where id=$1`, [policy]);
  await db.query(`select public.reconcile_policy_checkin($1,'2026-05-17')`, [account]);
  const items = (await db.query<{ status: string }>('select status from public.policy_checkin_items order by policy_id')).rows;
  expect(items).toEqual([{ status: 'superseded' }, { status: 'open' }]);
  expect((await db.query<{ status: string }>('select status from public.tasks')).rows[0].status).toBe('open');
  await db.query(`update public.policies set status='cancelled' where id=$1`, [otherPolicy]);
  await db.query(`select public.reconcile_policy_checkin($1,'2026-05-17')`, [account]);
  expect((await db.query<{ status: string }>('select status from public.tasks')).rows[0].status).toBe('completed');
  expect((await db.query<{ body: string }>('select body from public.client_activities')).rows[0].body).toContain('no client contact');
});

it('rejects invalid or changed policy terms', async () => {
  await db.query(`update public.policies set renewal_date='2026-08-01' where id=$1`, [policy]);
  await expect(queue(policy, '45-day')).rejects.toMatchObject({ code: '40001' });
  expect((await db.query<{ count: number }>('select count(*)::int as count from public.tasks')).rows[0].count).toBe(0);
});

it('starts disabled and rejects a stale settings update', async () => {
  const settings = (await db.query<{ enabled: boolean; revision: number; personal: unknown; commercial: unknown }>(
    'select enabled,revision,personal,commercial from public.policy_checkin_settings')).rows[0];
  expect(settings.enabled).toBe(false);
  const save = () => db.query('select public.save_policy_checkin_settings($1,$2,true,$3::jsonb,$4::jsonb)',
    [actor, settings.revision, JSON.stringify(settings.personal), JSON.stringify(settings.commercial)]);
  await save();
  await expect(save()).rejects.toMatchObject({ code: '40001' });
});

it('preserves a manual assignee even when ownership later matches and changes again', async () => {
  const second = '55555555-5555-4555-8555-555555555555';
  const third = '66666666-6666-4666-8666-666666666666';
  await db.query(`insert into public.agency_members values ($1,'second@example.test',true),($2,'third@example.test',true)`, [second, third]);
  await queue(policy, '45-day');
  await db.query(`update public.tasks set assignee='second@example.test'`);
  await db.query('update public.clients set agent_user_id=$2 where id=$1', [account, second]);
  await db.query(`select public.reconcile_policy_checkin($1,'2026-05-17')`, [account]);
  await db.query('update public.clients set agent_user_id=$2 where id=$1', [account, third]);
  await db.query(`select public.reconcile_policy_checkin($1,'2026-05-17')`, [account]);
  expect((await db.query<{ assignee: string }>('select assignee from public.tasks')).rows[0].assignee).toBe('second@example.test');
});

it('tracks account ownership automatically and applies snoozes to open checkpoints', async () => {
  const second = '55555555-5555-4555-8555-555555555555';
  await db.query(`insert into public.agency_members values ($1,'second@example.test',true)`, [second]);
  await queue(policy, '45-day');
  await db.query(`update public.tasks set due_date='2026-06-01T16:00:00Z'`);
  expect((await db.query<{ due_at: Date }>('select due_at from public.policy_checkin_items')).rows[0].due_at.toISOString())
    .toBe('2026-06-01T16:00:00.000Z');
  await db.query('update public.clients set agent_user_id=$2 where id=$1', [account, second]);
  await db.query(`select public.reconcile_policy_checkin($1,'2026-05-17')`, [account]);
  expect((await db.query<{ assignee: string }>('select assignee from public.tasks')).rows[0].assignee).toBe('second@example.test');
});

it('allows personal-task agents to work only their own assigned account check-ins', async () => {
  const other = '55555555-5555-4555-8555-555555555555';
  await db.query(`insert into public.agency_members values ($1,'other@example.test',true)`, [other]);
  await queue(policy, '45-day');
  const task = (await db.query<{ id: string }>('select id from public.tasks')).rows[0].id;
  await db.query(`insert into public.tasks(subject,created_by_user_id,account_id)
    values ('Personal task',$1,null),('Other linked task',$1,$2)`, [actor, account]);
  expect((await db.query<{ allowed: boolean }>(
    `select public.can_work_policy_checkin($1,$2,'tasks.edit') allowed`, [actor, task])).rows[0].allowed).toBe(true);
  expect((await db.query<{ count: number }>('select count(*)::int count from public.team_self_workspace_tasks($1)', [actor])).rows[0].count).toBe(2);
  expect((await db.query<{ subject: string }>('select subject from public.team_self_workspace_tasks($1) order by subject desc limit 1 offset 1', [actor])).rows)
    .toEqual([{ subject: 'Personal task' }]);
  expect((await db.query<{ allowed: boolean }>(
    `select public.can_work_policy_checkin($1,$2,'tasks.view') allowed`, [other, task])).rows[0].allowed).toBe(false);
  await db.query(`update public.tasks set assignee='other@example.test' where id=$1`, [task]);
  expect((await db.query<{ allowed: boolean }>(
    `select public.can_work_policy_checkin($1,$2,'tasks.edit') allowed`, [other, task])).rows[0].allowed).toBe(false);
  expect((await db.query<{ count: number }>('select count(*)::int count from public.team_self_workspace_tasks($1)', [actor])).rows[0].count).toBe(1);
  await db.query(`update public.clients set csr_user_id=$2 where id=$1`, [account, other]);
  expect((await db.query<{ allowed: boolean }>(
    `select public.can_work_policy_checkin($1,$2,'tasks.edit') allowed`, [other, task])).rows[0].allowed).toBe(true);
  expect((await db.query<{ count: number }>('select count(*)::int count from public.team_self_workspace_tasks($1)', [other])).rows[0].count).toBe(1);
  await db.query(`update public.agency_members set active=false where user_id=$1`, [other]);
  expect((await db.query<{ allowed: boolean }>(
    `select public.can_work_policy_checkin($1,$2,'tasks.edit') allowed`, [other, task])).rows[0].allowed).toBe(false);
});
