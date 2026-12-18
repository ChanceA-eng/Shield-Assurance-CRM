import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

const admin = '11111111-1111-4111-8111-111111111111';
const agent = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const client = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const lead = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const linked = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz);
    create table public.agency_members(user_id uuid primary key,active boolean,role text);
    create table public.grants_for_test(actor uuid,permission text,scope text);
    create function public.team_has_permission(p_actor uuid,p_permission text,p_required_scope text)
    returns boolean language sql stable as $$
      select exists(select 1 from public.grants_for_test g where g.actor=p_actor and g.permission=p_permission
        and (g.scope='agency' or g.scope=p_required_scope))
    $$;
    create function public.crm_normalize_address(value text) returns text language sql immutable as $$ select lower(value) $$;
    create table public.clients(id uuid primary key,full_name text,agent_user_id uuid,csr_user_id uuid);
    create table public.leads(id uuid primary key,full_name text,account_id uuid,agent_user_id uuid,csr_user_id uuid);
    create table public.communication_log(id uuid primary key,client_id uuid,channel text,direction text,body text,
      sent_at timestamptz,read_at timestamptz,metadata jsonb,subject text);
    insert into auth.users values ('${admin}',now(),null),('${agent}',now(),null),('${other}',now(),null);
    insert into agency_members values ('${admin}',true,'admin'),('${agent}',true,'agent'),('${other}',true,'agent');
    insert into grants_for_test values
      ('${admin}','messages.view','agency'),('${admin}','accounts.view','agency'),('${admin}','leads.view','agency'),('${admin}','team.manage','agency'),
      ('${agent}','messages.view','assigned'),('${agent}','accounts.view','assigned'),('${agent}','leads.view','assigned'),
      ('${other}','messages.view','assigned'),('${other}','accounts.view','assigned'),('${other}','leads.view','assigned');
    insert into clients values ('${client}','Account','${agent}',null);
    insert into leads values ('${lead}','Lead',null,'${agent}',null),('${linked}','Linked','${client}','${other}',null);
  `);
  const views = await readFile(new URL('../../../supabase/migrations/20261102151000_operational_surfaces.sql', import.meta.url), 'utf8');
  await db.exec(`${views.slice(0, views.indexOf('create or replace view public.conversation_inbox'))} commit;`);
  const permissions = await readFile(new URL('../../../supabase/migrations/20261120050000_assigned_conversation_reads.sql', import.meta.url), 'utf8');
  await db.exec(`${permissions.slice(0, permissions.indexOf('create function public.team_conversation_thread'))} commit;`);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261217200000_dashboard_unread_radar.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261219020000_dashboard_message_preview.sql', import.meta.url), 'utf8'));
});
afterEach(async () => { await db.close(); });

type Result = { unread: number; waiting: number; uncertain: number; previews: Array<{
  conversation_key: string; snippet: string; unread: boolean; reply_status: 'waiting' | 'uncertain' | null;
}> };
async function radar(actor = agent, selected = agent): Promise<Result> {
  const result = await db.query<{ value: Result }>(
    'select dashboard_unread_radar($1,$2) as value', [actor, selected]);
  return result.rows[0]!.value;
}

it('counts distinct shared unread email/SMS conversations and follows canonical account ownership', async () => {
  await db.exec(`
    insert into communication_log values
      ('00000000-0000-4000-8000-000000000001','${client}','email','inbound','old','2026-01-01',null,'{}'),
      ('00000000-0000-4000-8000-000000000002',null,'sms','inbound','linked message','2026-01-03',null,'{"lead_id":"${linked}"}'),
      ('00000000-0000-4000-8000-000000000003',null,'email','inbound','lead message','2026-01-02',null,'{"lead_id":"${lead}"}'),
      ('00000000-0000-4000-8000-000000000004','${client}','email','inbound','read','2026-01-04',now(),'{}'),
      ('00000000-0000-4000-8000-000000000005','${client}','sms','outbound','outbound','2026-01-05',null,'{}'),
      ('00000000-0000-4000-8000-000000000006','${client}','in_app','inbound','unsupported','2026-01-06',null,'{}'),
      ('00000000-0000-4000-8000-000000000007',null,'email','inbound','unmatched','2026-01-07',null,'{}');
  `);
  expect(await radar()).toEqual({ unread: 2, waiting: 1, uncertain: 1, previews: [
    expect.objectContaining({ conversation_key: `lead:${lead}`, snippet: 'lead message', reply_status: 'waiting' }),
    expect.objectContaining({ conversation_key: `client:${client}`, snippet: 'read', reply_status: 'uncertain' }),
  ] });
  expect((await radar(other, other)).unread).toBe(0);
  await db.exec(`update communication_log set read_at=now() where id in
    ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002')`);
  expect((await radar()).unread).toBe(1);
  await db.exec(`update leads set agent_user_id='${other}' where id='${lead}'`);
  expect((await radar()).unread).toBe(0);
  expect((await radar(other, other)).unread).toBe(1);
});

it('returns exact counts independent of the five-preview limit', async () => {
  await db.exec(`
    insert into clients select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Client '||n,'${agent}'::uuid,null
      from generate_series(1,8) n;
    insert into communication_log select ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
      ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'email','inbound','message',
      '2026-01-01'::timestamptz,null,'{}'::jsonb from generate_series(1,8) n;
  `);
  const result = await radar();
  expect(result.unread).toBe(8);
  expect(result.waiting).toBe(8);
  expect(result.uncertain).toBe(0);
  expect(result.previews).toHaveLength(5);
  expect(result.previews.map((row) => row.conversation_key)).toEqual([...result.previews.map((row) => row.conversation_key)].sort());
});

it('returns the subject and preserved message lines from the selected inbound message', async () => {
  await db.query(`insert into communication_log(id,client_id,channel,direction,body,sent_at,read_at,metadata,subject)
    values ($1,$2,'email','inbound',$3,now(),null,'{}',$4)`, [
    '00000000-0000-4000-8000-000000000001', client, 'Checking\n\n*Agent Name*', 'Re: Policy review',
  ]);
  expect((await radar()).previews[0]).toMatchObject({
    snippet: 'Checking\n\n*Agent Name*', subject: 'Re: Policy review', channel: 'email',
  });
});

it('distinguishes the strict 24-hour boundary, later/failed outbounds and ambiguous ordering', async () => {
  await db.exec(`
    begin;
    insert into clients select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Client '||n,'${agent}'::uuid,null
      from generate_series(1,11) n;
    insert into communication_log select ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
      ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'email','inbound','inbound '||n,
      case when n=2 then now()-interval '24 hours' when n in (8,11) then now()-interval '1 hour'
        when n=9 then null else now()-interval '25 hours' end,
      case when n in (1,8) then null else now() end,'{}'::jsonb from generate_series(1,11) n;
    insert into communication_log values
      ('30000000-0000-4000-8000-000000000016','10000000-0000-4000-8000-000000000006','email','inbound','older inbound',now()-interval '40 hours',now(),'{}'),
      ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003','email','outbound','earlier',now()-interval '26 hours',null,'{}'),
      ('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004','email','outbound','failed',now()-interval '23 hours',null,'{"delivery_status":"failed"}'),
      ('30000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000005','sms','outbound','unknown',now()-interval '23 hours',null,'{}'),
      ('30000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000006','email','outbound','earlier',now()-interval '26 hours',null,'{}'),
      ('30000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000007','email','outbound','same time',now()-interval '25 hours',null,'{}'),
      ('30000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000010','email','outbound','no time',null,null,'{}'),
      ('30000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000011','email','outbound','recent',now()-interval '30 minutes',null,'{}');
  `);
  const result = await radar();
  expect(result).toMatchObject({ unread: 2, waiting: 3, uncertain: 5 });
  expect(result.previews).toHaveLength(5);
  expect(result.previews.map((row) => row.reply_status)).toEqual(['waiting', 'waiting', 'waiting', 'uncertain', 'uncertain']);
  expect(result.previews[0]).toMatchObject({ conversation_key: 'client:10000000-0000-4000-8000-000000000001', unread: true });
  expect(new Set(result.previews.map((row) => row.conversation_key)).size).toBe(5);
  await db.exec('rollback');
});

it('enforces viewer record scope and selected-agent authorization', async () => {
  await db.exec(`insert into communication_log values
    ('00000000-0000-4000-8000-000000000001','${client}','email','inbound','message',now(),null,'{}')`);
  expect((await radar(admin, agent)).unread).toBe(1);
  await db.exec(`update grants_for_test set scope='assigned' where actor='${admin}' and permission='accounts.view'`);
  expect((await radar(admin, agent)).unread).toBe(0);
  await expect(radar(agent, other)).rejects.toThrow('Administrator access');
  await db.exec(`delete from grants_for_test where actor='${admin}' and permission='team.manage'`);
  await expect(radar(admin, agent)).rejects.toThrow('Administrator access');
  await db.exec(`update agency_members set active=false where user_id='${other}'`);
  await expect(radar(admin, other)).rejects.toThrow('active agent');
  await db.exec(`delete from grants_for_test where actor='${agent}' and permission='messages.view'`);
  await expect(radar()).rejects.toThrow('Conversation access');
  await db.exec(`update auth.users set banned_until=now()+interval '1 day' where id='${admin}'`);
  await expect(radar(admin, admin)).rejects.toThrow('Conversation access');
});

it('includes CSR-owned conversations only when the viewer already has access', async () => {
  await db.query(`update clients set csr_user_id=$1 where id=$2`, [other, client]);
  await db.exec(`insert into communication_log values
    ('00000000-0000-4000-8000-000000000001','${client}','email','inbound','message',now(),null,'{}')`);
  expect((await radar(admin, other)).unread).toBe(1);
  expect((await radar(other, other)).unread).toBe(0);
});

it('is executable only by service role and does not change read state', async () => {
  const privileges = await db.query<{ anon: boolean; authenticated: boolean; service: boolean }>(`
    select has_function_privilege('anon','public.dashboard_unread_radar(uuid,uuid)','execute') as anon,
      has_function_privilege('authenticated','public.dashboard_unread_radar(uuid,uuid)','execute') as authenticated,
      has_function_privilege('service_role','public.dashboard_unread_radar(uuid,uuid)','execute') as service`);
  expect(privileges.rows[0]).toEqual({ anon: false, authenticated: false, service: true });
  await expect(db.query('select dashboard_unread_radar(null,null)')).rejects.toMatchObject({ code: '42501' });
  await db.exec(`insert into communication_log values
    ('00000000-0000-4000-8000-000000000001','${client}','email','inbound','message',now(),null,'{}')`);
  await radar();
  expect((await db.query('select read_at from communication_log')).rows[0]).toEqual({ read_at: null });
});
