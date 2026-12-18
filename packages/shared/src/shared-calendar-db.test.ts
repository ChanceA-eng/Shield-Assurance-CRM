import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const owner = '10000000-0000-4000-8000-000000000001';
const colleague = '20000000-0000-4000-8000-000000000002';
const event = '30000000-0000-4000-8000-000000000003';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz,raw_user_meta_data jsonb default '{}');
    create table agency_members(user_id uuid primary key references auth.users(id),email text,role text,active boolean default true,
      sender_profile jsonb,team_name text,avatar_kind text,avatar_value text,created_at timestamptz default now());
    create table clients(id uuid primary key,agent_user_id uuid,csr_user_id uuid);
    create table leads(id uuid primary key,agent_user_id uuid,csr_user_id uuid,account_id uuid,archived_at timestamptz);
    create table outreach_settings(id integer,timezone text);
    insert into outreach_settings values(1,'America/Phoenix');
    create table events(id uuid primary key,subject text,title text,description text,event_date date,event_time text,
      all_day boolean default false,status text default 'scheduled',related_type text,related_id uuid,client_id uuid,
      task_id uuid,created_at timestamptz default now(),updated_at timestamptz default now());
    create table tasks(id uuid primary key default gen_random_uuid(),subject text,description text,due_date timestamptz,
      status text,priority text,related_type text,related_id uuid,event_id uuid,account_id uuid,created_by text,updated_by text,
      created_at timestamptz default now());
    create table notifications(client_id uuid,type text,message text,href text,read boolean);
    create table agency_audit(id bigint generated always as identity,actor_id uuid,target_id uuid,action text,details jsonb,created_at timestamptz default now());
    create function team_has_permission(uuid,text,text) returns boolean language sql as $$ select false $$;
    create function save_calendar_event(uuid,jsonb,boolean,text) returns jsonb language sql as $$ select '{}'::jsonb $$;
  `);
  await db.query(`insert into auth.users(id,email_confirmed_at) values($1,now()),($2,now())`, [owner, colleague]);
  await db.query(`insert into agency_members(user_id,email,role,team_name) values($1,'owner@example.test','owner','Alex Agent'),
    ($2,'colleague@example.test','agent','Sam Support')`, [owner, colleague]);
  for (const migration of ['20261109160000_google_calendar_appointments.sql', '20261109170000_calendar_task_status_sync.sql', '20261109180000_zoom_appointments.sql',
    '20261120048000_scoped_team_calendar.sql', '20261218210000_shared_agency_calendar.sql']) {
    const sql = await readFile(new URL(`../../../supabase/migrations/${migration}`, import.meta.url), 'utf8');
    await db.exec(sql.replace(/^\uFEFF/, ''));
  }
}, 30000);
afterEach(async () => { await db.close(); });

const save = (actor: string, changes: Record<string, unknown>, create = false, id = event) =>
  db.query<{ saved: { user_id: string; revision: number; status: string; google_event_id: string | null } }>(
    'select save_calendar_event($1,$2,$3,$4,$5) as saved', [id, changes, create, actor === owner ? 'Alex Agent' : 'Sam Support', actor]);
const create = () => save(owner, { subject: 'Coverage review', event_date: '2030-01-15', event_time: '10:00' }, true);

it('shares full CRM appointments and allows noted edits without record grants while preserving owner and meeting identity', async () => {
  await create();
  await db.query(`insert into clients(id,agent_user_id) values($1,$2)`, [event, owner]);
  await db.query(`update events set related_type='client',related_id=$1,client_id=$1 where id=$1`, [event]);
  await db.query(`update events set google_event_id='crm-existing',google_meet_url='https://meet.google.com/example' where id=$1`, [event]);
  expect((await db.query('select id,subject from team_calendar_events($1)', [colleague])).rows)
    .toEqual([{ id: event, subject: 'Coverage review' }]);
  const changed = await save(colleague, { event_time: '11:00', expected_revision: 1, change_note: 'Client called; original agent is absent.' });
  expect(changed.rows[0].saved).toMatchObject({ user_id: owner, google_event_id: 'crm-existing', revision: 2 });
  expect((await db.query('select actor_name,note from calendar_change_history($1,$2)', [owner, event])).rows)
    .toEqual([{ actor_name: 'Sam Support', note: 'Client called; original agent is absent.' }]);
  await expect(save(colleague, { related_id: colleague, expected_revision: 2, change_note: 'Attempt to relink an unavailable account.' }))
    .rejects.toMatchObject({ code: '42501' });
  const cancelled = await save(colleague, { status: 'cancelled', expected_revision: 2, change_note: 'Client requested cancellation.' });
  expect(cancelled.rows[0].saved).toMatchObject({ user_id: owner, status: 'cancelled' });
  expect((await db.query('select status from tasks where event_id=$1', [event])).rows).toEqual([{ status: 'cancelled' }]);
});

it('rejects missing notes, stale edits, and overlapping appointments for the original owner atomically', async () => {
  await create();
  for (const change_note of [null, '', '   ', 'x'.repeat(2001)]) {
    await expect(save(colleague, { event_time: '11:00', expected_revision: 0, change_note })).rejects.toMatchObject({ code: '22023' });
  }
  await expect(save(colleague, { event_time: '11:00', change_note: 'Client called.' })).rejects.toMatchObject({ code: 'PT409' });
  await save(owner, { subject: 'Another meeting', event_date: '2030-01-15', event_time: '11:00' }, true,
    '40000000-0000-4000-8000-000000000004');
  await expect(save(colleague, { event_time: '11:00', expected_revision: 0, change_note: 'Client called.' })).rejects.toMatchObject({ code: 'PT409' });
  await save(colleague, { event_time: '12:00', expected_revision: 0, change_note: 'Client called.' });
  await expect(save(owner, { event_time: '13:00', expected_revision: 0, change_note: 'Stale editor.' })).rejects.toMatchObject({ code: 'PT409' });
  expect((await db.query('select event_time from events where id=$1', [event])).rows).toEqual([{ event_time: '12:00' }]);
  expect((await db.query('select count(*)::integer as count from calendar_change_history($1,$2)', [owner, event])).rows).toEqual([{ count: 1 }]);
});

it('assigns unused stable colors, rejects duplicate choices, and blocks inactive or banned members', async () => {
  await db.exec(`insert into auth.users(id,email_confirmed_at)
    select ('50000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,now() from generate_series(1,15) i;
    insert into agency_members(user_id,email,role)
    select id,'extra-'||id::text||'@example.test','agent' from auth.users where id::text like '50000000-%';`);
  const roster = await db.query<{ user_id: string; color: string }>('select * from calendar_team($1)', [owner]);
  expect(new Set(roster.rows.map((row) => row.color)).size).toBe(17);
  expect((await db.query('select user_id,color from calendar_team($1)', [colleague])).rows)
    .toEqual(roster.rows.map(({ user_id, color }) => ({ user_id, color })));
  const otherColor = roster.rows.find((row) => row.user_id === owner)!.color;
  await expect(db.query('select set_calendar_color($1,$2)', [colleague, otherColor])).rejects.toMatchObject({ code: 'PT409' });
  await db.query(`select set_calendar_color($1,'#112233')`, [colleague]);
  expect((await db.query('select color from calendar_team($1) where user_id=$1', [colleague])).rows).toEqual([{ color: '#112233' }]);
  await db.query(`update agency_members set avatar_kind='preset',avatar_value='preset-2' where user_id=$1`, [colleague]);
  expect((await db.query('select avatar_kind,avatar_value from calendar_team($1) where user_id=$1', [colleague])).rows)
    .toEqual([{ avatar_kind: 'preset', avatar_value: 'preset-2' }]);
  await db.query('update agency_members set active=false where user_id=$1', [colleague]);
  await expect(db.query('select * from team_calendar_events($1)', [colleague])).rejects.toMatchObject({ code: '42501' });
  await db.query(`update auth.users set banned_until=now()+interval '1 day' where id=$1`, [owner]);
  await expect(db.query('select * from calendar_team($1)', [owner])).rejects.toMatchObject({ code: '42501' });
  expect((await db.query(`select has_table_privilege('authenticated','calendar_member_preferences','update') as allowed`)).rows).toEqual([{ allowed: false }]);
  await db.query('delete from agency_members where user_id=$1', [colleague]);
  expect((await db.query('select user_id from calendar_member_preferences where user_id=$1', [colleague])).rows).toEqual([]);
});
