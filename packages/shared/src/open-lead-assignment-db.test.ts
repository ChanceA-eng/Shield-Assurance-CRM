import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const actor = '11111111-1111-4111-8111-111111111111';
const agent = '22222222-2222-4222-8222-222222222222';
const inactive = '33333333-3333-4333-8333-333333333333';
const lead = '44444444-4444-4444-8444-444444444444';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.team_permission_catalog(permission text primary key,scopes text[]);
    create table public.team_profile_presets(name text,grants jsonb,version int,updated_at timestamptz);
    create table public.team_role_bundles(id text,grants jsonb,version int,updated_at timestamptz);
    create table public.agency_members(user_id uuid primary key,active boolean,role_title text,
      direct_grants jsonb,team_role_id text,access_version int,updated_at timestamptz,email text,team_name text);
    create table public.leads(id uuid primary key,status text,archived_at timestamptz,agent_user_id uuid,csr_user_id uuid,full_name text);
    create table public.interactions(id uuid,lead_id uuid,client_id uuid,archived_at timestamptz,
      content text,note_type text,author_name text,created_at timestamptz);
    create table public.events(id uuid,related_type text,related_id uuid,client_id uuid,subject text,
      event_date date,event_time time,status text);
    create table public.agency_audit(actor_id uuid,target_id uuid,action text,details jsonb);
    create function public.team_has_permission(p_actor uuid,p_permission text,p_scope text) returns boolean language sql as $$
      select exists(select 1 from public.agency_members where user_id=p_actor and active and direct_grants ? p_permission)
    $$;
  `);
  await db.query(`insert into public.agency_members values
    ($1,true,'CSR','{"leads.view":"assigned","unrelated":"agency"}',null,1,now(),'csr@example.test',null),
    ($2,true,'Producer','{"leads.view":"assigned"}',null,1,now(),'agent@example.test',null),
    ($3,false,'Producer','{"leads.view":"assigned"}',null,1,now(),'inactive@example.test',null)`, [actor, agent, inactive]);
  await db.query(`insert into public.leads values ($1,'new',null,null,null,'Example lead')`, [lead]);
  await db.exec(`insert into public.team_profile_presets values
    ('Producer','{"tasks.view":"self"}',1,now()),
    ('Account Service','{"tasks.view":"self"}',1,now()),
    ('CSR','{"tasks.view":"self"}',1,now()),
    ('Other','{"tasks.view":"self"}',1,now());`);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261216220000_open_lead_assignment.sql', import.meta.url), 'utf8'));
});

afterEach(async () => { await db.close(); });

it('upgrades only eligible active roles without removing unrelated grants', async () => {
  const rows = (await db.query<{ user_id: string; direct_grants: Record<string, string>; access_version: number }>(
    'select user_id,direct_grants,access_version from public.agency_members order by user_id')).rows;
  expect(rows[0].direct_grants).toEqual({ 'leads.view': 'assigned', 'leads.open_assign': 'agency', unrelated: 'agency' });
  expect(rows[0].access_version).toBe(2);
  expect(rows[2].direct_grants).toEqual({ 'leads.view': 'assigned' });
  expect(rows[2].access_version).toBe(1);
  const presets = (await db.query<{ name: string; grants: Record<string, string> }>(
    'select name,grants from public.team_profile_presets order by name')).rows;
  expect(presets.map(({ name, grants }) => [name, grants['leads.open_assign'], grants['tasks.view']])).toEqual([
    ['Account Service', 'agency', 'self'], ['CSR', 'agency', 'self'],
    ['Other', undefined, 'self'], ['Producer', 'agency', 'self'],
  ]);
});

it('assigns an active agent atomically, records history, and rejects stale or inactive choices', async () => {
  const assign = (target: string, revision: number) =>
    db.query('select public.assign_open_lead($1,$2,$3,$4)', [actor, lead, target, revision]);
  await expect(assign(inactive, 1)).rejects.toMatchObject({ code: '22023' });
  await assign(agent, 1);
  await expect(assign(actor, 1)).rejects.toMatchObject({ code: '40001' });
  expect((await db.query<{ agent_user_id: string; open_assignment_revision: number }>(
    'select agent_user_id,open_assignment_revision from public.leads')).rows[0])
    .toEqual({ agent_user_id: agent, open_assignment_revision: 2 });
  expect((await db.query<{ count: number }>('select count(*)::int count from public.agency_audit')).rows[0].count).toBe(1);
});

it('prevents reassignment of closed or archived leads and invalidates revisions across status changes', async () => {
  await db.query(`update public.leads set status='won' where id=$1`, [lead]);
  await expect(db.query('select public.assign_open_lead($1,$2,$3,1)', [actor, lead, agent])).rejects.toMatchObject({ code: 'P0002' });
  await expect(db.query('update public.leads set agent_user_id=$2 where id=$1', [lead, agent])).rejects.toMatchObject({ code: '23514' });
  await db.query(`update public.leads set status='new' where id=$1`, [lead]);
  await expect(db.query('select public.assign_open_lead($1,$2,$3,1)', [actor, lead, agent])).rejects.toMatchObject({ code: '40001' });
  await db.query('update public.leads set archived_at=now() where id=$1', [lead]);
  await expect(db.query('select public.assign_open_lead($1,$2,$3,4)', [actor, lead, agent])).rejects.toMatchObject({ code: 'P0002' });
});

it('returns only open lead-specific notes and appointments to authorized collaborators', async () => {
  await db.query(`insert into public.interactions values
    (gen_random_uuid(),$1,null,null,'Lead note','general','Agent',now()),
    (gen_random_uuid(),$1,$2,null,'Linked lead note','general','Agent',now()),
    (gen_random_uuid(),null,$2,null,'Account note','general','Agent',now()),
    (gen_random_uuid(),$1,null,now(),'Archived note','general','Agent',now())`, [lead, agent]);
  await db.query(`insert into public.events values
    (gen_random_uuid(),'lead',$1,null,'Lead appointment','2026-01-01',null,'scheduled'),
    (gen_random_uuid(),'lead',$1,$2,'Linked lead appointment','2026-01-01',null,'scheduled'),
    (gen_random_uuid(),'client',$1,null,'Other appointment','2026-01-01',null,'scheduled')`, [lead, agent]);
  const result = await db.query<{ value: { notes: Array<{ content: string }>; appointments: Array<{ subject: string }>; members: unknown[] } }>(
    'select public.open_lead_collaboration($1,$2) value', [actor, lead]);
  expect(result.rows[0].value.notes.map((note) => note.content).sort()).toEqual(['Lead note', 'Linked lead note']);
  expect(result.rows[0].value.appointments.map((event) => event.subject).sort()).toEqual(['Lead appointment', 'Linked lead appointment']);
  expect(result.rows[0].value.members).toHaveLength(2);
  await expect(db.query('select public.open_lead_collaboration($1,$2)', [inactive, lead])).rejects.toMatchObject({ code: '42501' });
  await db.query(`update public.leads set status='won' where id=$1`, [lead]);
  await expect(db.query('select public.open_lead_collaboration($1,$2)', [actor, lead])).rejects.toMatchObject({ code: 'P0002' });
});
