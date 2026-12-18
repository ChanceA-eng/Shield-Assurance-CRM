import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const owner = '11111111-1111-4111-8111-111111111111';
const agent = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.agency_members(user_id uuid primary key,email text,team_name text,role text,active boolean);
    create table public.tasks(id integer primary key,assignee text,visible_to uuid);
    create view public.active_workspace_tasks as select * from public.tasks;
    create function public.team_has_permission(uuid,text,text) returns boolean language sql as $$
      select case when $1='${owner}' then true when $2='team.manage' then false
        when $3='agency' then false else true end $$;
    create function public.team_assigned_workspace_tasks(uuid,boolean) returns setof public.tasks language sql as $$
      select * from public.tasks where visible_to=$1 $$;
    create function public.team_self_workspace_tasks(uuid) returns setof public.tasks language sql as $$
      select * from public.tasks where visible_to=$1 $$;
    insert into public.agency_members values
      ('${owner}','owner@example.test','Owner','owner',true),
      ('${agent}','agent@example.test','Casey','agent',true),
      ('${other}','other@example.test','Other','agent',true);
    insert into public.tasks values
      (1,' agent@example.test ','${agent}'),(2,'Casey','${agent}'),
      (3,'other@example.test','${other}'),(4,'agent@example.test','${other}'),
      (5,null,'${agent}');
  `);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261217190000_personal_dashboard_tasks.sql', import.meta.url), 'utf8'));
});

afterEach(async () => { await db.close(); });

it('intersects personal assignment with the viewer task scope', async () => {
  const result = await db.query<{ id: number }>('select id from dashboard_personal_tasks($1,$2) order by id', [agent, agent]);
  expect(result.rows.map((row) => row.id)).toEqual([1, 2]);
  const admin = await db.query<{ id: number }>('select id from dashboard_personal_tasks($1,$2) order by id', [owner, agent]);
  expect(admin.rows.map((row) => row.id)).toEqual([1, 2, 4]);
  await expect(db.query('select * from dashboard_personal_tasks($1,$2)', [agent, other])).rejects.toMatchObject({ code: '42501' });
});

it('does not attribute ambiguous names or inactive targets', async () => {
  await db.query(`update agency_members set team_name='casey',active=false where user_id=$1`, [other]);
  const result = await db.query<{ id: number }>('select id from dashboard_personal_tasks($1,$2) order by id', [owner, agent]);
  expect(result.rows.map((row) => row.id)).toEqual([1, 4]);
  await expect(db.query('select * from dashboard_personal_tasks($1,$2)', [owner, other])).rejects.toMatchObject({ code: '22023' });
});

it('allows only the service role to invoke the scoped query', async () => {
  const result = await db.query<{ anon: boolean; authenticated: boolean; service: boolean }>(`
    select has_function_privilege('anon','public.dashboard_personal_tasks(uuid,uuid)','execute') as anon,
      has_function_privilege('authenticated','public.dashboard_personal_tasks(uuid,uuid)','execute') as authenticated,
      has_function_privilege('service_role','public.dashboard_personal_tasks(uuid,uuid)','execute') as service`);
  expect(result.rows[0]).toEqual({ anon: false, authenticated: false, service: true });
  await expect(db.query('select * from dashboard_personal_tasks(null,null)')).rejects.toMatchObject({ code: '42501' });
});
