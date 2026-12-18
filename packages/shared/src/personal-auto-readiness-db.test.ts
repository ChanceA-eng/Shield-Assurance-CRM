import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

let db: PGlite;
const actor = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const lead = '33333333-3333-4333-8333-333333333333';
const client = '44444444-4444-4444-8444-444444444444';

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create table public.agency_members(user_id uuid primary key, active boolean, role text);
    create table public.clients(id uuid primary key, agent_user_id uuid, csr_user_id uuid);
    create table public.leads(id uuid primary key, account_id uuid references public.clients(id) on delete set null, agent_user_id uuid, csr_user_id uuid);`);
  await db.query('insert into auth.users values($1),($2)', [actor, other]);
  await db.query("insert into public.agency_members values($1,true,'agent'),($2,true,'agent')", [actor, other]);
  await db.query('insert into public.clients values($1,$2,null)', [client, actor]);
  await db.query('insert into public.leads values($1,$2,$3,null)', [lead, client, actor]);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261219065000_personal_auto_readiness.sql', import.meta.url), 'utf8'));
});

afterEach(async () => { await db.close(); });

it('restricts review decisions to assigned records and the service role', async () => {
  await expect(db.query("select public.personal_auto_decision_scope($1,'lead',$2)", [other, lead])).rejects.toMatchObject({ code: '42501' });
  await expect(db.query("select public.record_personal_auto_decision($1,'lead',$2,null,'Agent','ready',null,$3,'{}')",
    [actor, lead, 'a'.repeat(64)])).rejects.toMatchObject({ code: 'PT409' });
  const permissions = await db.query<{ direct: boolean; service: boolean }>(`select
    has_function_privilege('authenticated','public.record_personal_auto_decision(uuid,text,uuid,uuid,text,text,text,text,jsonb)','execute') as direct,
    has_function_privilege('service_role','public.record_personal_auto_decision(uuid,text,uuid,uuid,text,text,text,text,jsonb)','execute') as service`);
  expect(permissions.rows[0]).toEqual({ direct: false, service: true });
});

it('removes review snapshots when the subject or linked account is deleted', async () => {
  await db.query("select public.record_personal_auto_decision($1,'lead',$2,$3,'Agent','ready',null,$4,'{}')",
    [actor, lead, client, 'a'.repeat(64)]);
  await db.query('delete from public.clients where id=$1', [client]);
  const result = await db.query<{ count: number }>('select count(*)::int as count from public.personal_auto_readiness_decisions');
  expect(result.rows[0].count).toBe(0);
});

it('retains and invalidates review history when a lead is merged', async () => {
  const survivor = '55555555-5555-4555-8555-555555555555';
  await db.query('insert into public.leads values($1,$2,$3,null)', [survivor, client, actor]);
  await db.query("select public.record_personal_auto_decision($1,'lead',$2,$3,'Agent','ready',null,$4,'{}')",
    [actor, lead, client, 'a'.repeat(64)]);
  await db.query('update public.personal_auto_readiness_decisions set lead_id=$1 where lead_id=$2', [survivor, lead]);
  await db.query('delete from public.leads where id=$1', [lead]);
  const result = await db.query<{ lead_id: string; record_id: string; linked_client_id: string }>(
    'select lead_id,record_id,linked_client_id from public.personal_auto_readiness_decisions');
  expect(result.rows).toEqual([{ lead_id: survivor, record_id: survivor, linked_client_id: client }]);
});
