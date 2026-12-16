import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { beforeEach, afterEach, expect, it } from 'vitest';

const client = '11111111-1111-4111-8111-111111111111';
const policy = '22222222-2222-4222-8222-222222222222';
const nextPolicy = '33333333-3333-4333-8333-333333333333';
const actor = '44444444-4444-4444-8444-444444444444';
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.clients (id uuid primary key);
    create table public.policies (id uuid primary key, client_id uuid, account_id uuid, prior_policy_id uuid,
      renewal_date date, expiration_date date, status text);
    create table public.renewal_reviews (id uuid primary key default gen_random_uuid(), policy_id uuid, account_id uuid,
      renewal_term date, status text, next_policy_id uuid, version integer default 1, updated_at timestamptz default now());
    create function public.validate_renewal_review() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger renewal_review_validate_trigger before insert or update on public.renewal_reviews
      for each row execute function public.validate_renewal_review();
  `);
  await db.query('insert into public.clients values ($1)', [client]);
  await db.query(`insert into public.policies(id,client_id,account_id,renewal_date,expiration_date,status)
    values($1,$2,$2,'2026-07-01','2026-07-01','lapsed')`, [policy, client]);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261211140000_retention_center.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261211150000_retention_past_due_reviews.sql', import.meta.url), 'utf8'));
});
afterEach(async () => { await db.close(); });

it('audits settings and opportunity decisions and increments revisions', async () => {
  await db.query('update public.retention_center_settings set premium_percent=15,updated_by=$1 where id=1', [actor]);
  await db.query(`insert into public.retention_opportunity_decisions(account_id,suggestion_type,evidence_key,disposition,assigned_to,updated_by)
    values($1,'home_auto',repeat('a',64),'follow_up',$2,$2)`, [client, actor]);
  await db.query(`update public.retention_opportunity_decisions set disposition='outside_coverage' where account_id=$1`, [client]);
  const { rows } = await db.query<{ record_type: string; revision: number }>(
    `select record_type,(snapshot->>'revision')::int as revision from public.retention_center_audit order by id`);
  expect(rows).toEqual([{ record_type: 'retention_center_settings', revision: 2 },
    { record_type: 'retention_opportunity_decisions', revision: 1 }, { record_type: 'retention_opportunity_decisions', revision: 2 }]);
  await expect(db.query('update public.retention_center_settings set premium_percent=-1 where id=1')).rejects.toMatchObject({ code: '23514' });
  const permissions = await db.query<{ direct: boolean; service: boolean }>(`select
    has_table_privilege('authenticated','public.retention_opportunity_decisions','select') as direct,
    has_table_privilege('service_role','public.retention_opportunity_decisions','select') as service`);
  expect(permissions.rows[0]).toEqual({ direct: false, service: true });
});

it('rejects offers after a policy term changes', async () => {
  const insert = (term: string) => db.query(`insert into public.retention_renewal_offers
    (account_id,policy_id,renewal_term,carrier,premium,effective_date,expiration_date,source_reference,updated_by)
    values($1,$2,$3,'Carrier',1200,'2026-07-01','2027-07-01','Proposal',$4)`, [client, policy, term, actor]);
  await expect(insert('2026-07-02')).rejects.toMatchObject({ code: '40001' });
  await insert('2026-07-01');
  await db.query(`update public.policies set renewal_date='2026-08-01' where id=$1`, [policy]);
  await expect(db.query(`update public.retention_renewal_offers set premium=1300 where policy_id=$1`, [policy]))
    .rejects.toMatchObject({ code: '40001' });
});

it('permits past-due investigation but requires a linked issued term for renewal', async () => {
  await db.query(`insert into public.renewal_reviews(policy_id,account_id,renewal_term,status)
    values($1,$2,'2026-07-01','in_review')`, [policy, client]);
  await db.query(`insert into public.policies(id,client_id,account_id,prior_policy_id,status)
    values($1,$2,$2,$3,'cancelled')`, [nextPolicy, client, policy]);
  await expect(db.query(`update public.renewal_reviews set status='renewed',next_policy_id=$1 where policy_id=$2`, [nextPolicy, policy]))
    .rejects.toMatchObject({ code: '23514' });
  await db.query(`update public.policies set status='issued' where id=$1`, [nextPolicy]);
  await db.query(`update public.renewal_reviews set status='renewed',next_policy_id=$1 where policy_id=$2`, [nextPolicy, policy]);
  expect((await db.query<{ version: number }>('select version from public.renewal_reviews')).rows[0].version).toBe(2);
});
