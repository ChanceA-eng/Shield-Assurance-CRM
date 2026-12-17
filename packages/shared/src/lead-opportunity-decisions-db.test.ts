import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, expect, it } from 'vitest';

let db: PGlite;
const lead = '11111111-1111-4111-8111-111111111111';
const actor = '22222222-2222-4222-8222-222222222222';
const account = '33333333-3333-4333-8333-333333333333';
const asset = '44444444-4444-4444-8444-444444444444';
const snapshot = { account_id: account, primary_coverage: 'Home', line_of_business: 'personal', form_payload: null };
async function save(options: { revision?: number | null; assets?: unknown[]; leadSnapshot?: object; scope?: string; accountScope?: string; visible?: boolean } = {}) {
  return db.query<{ result: { id: string; revision: number } }>(
    `select public.save_lead_opportunity_decision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as result`,
    [lead, actor, options.scope ?? 'assigned', options.accountScope ?? 'assigned', ['new', 'contacted', 'quoted'],
      JSON.stringify(options.leadSnapshot ?? snapshot), options.visible ?? true, JSON.stringify(options.assets ?? []),
      'personal_auto', 'a'.repeat(64), 'reviewed', '', options.revision ?? null]);
}
beforeEach(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.clients(id uuid primary key, agent_user_id uuid, csr_user_id uuid);
    create table public.leads(id uuid primary key, account_id uuid references public.clients(id) on delete set null, primary_coverage text, line_of_business text,
      form_payload jsonb, status text, archived_at timestamptz, agent_user_id uuid, csr_user_id uuid);
    create table public.client_assets(id uuid primary key, lead_id uuid references public.leads(id) on delete set null,
      client_id uuid references public.clients(id) on delete cascade, asset_type text, archived_at timestamptz);`);
  await db.query('insert into public.clients(id,agent_user_id) values($1,$2)', [account, actor]);
  await db.query(`insert into public.leads(id,account_id,primary_coverage,line_of_business,status,agent_user_id)
    values($1,$2,'Home','personal','new',$3)`, [lead, account, actor]);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261216190000_lead_opportunity_decisions.sql', import.meta.url), 'utf8'));
});

it('writes only against current scoped lead and asset evidence', async () => {
  const saved = await save();
  expect(saved.rows[0].result).toMatchObject({ revision: 1 });
  await expect(save()).rejects.toMatchObject({ code: '23505' });
  await db.query(`insert into public.client_assets(id,lead_id,client_id,asset_type) values($1,$2,$3,'vehicle')`, [asset, lead, account]);
  await expect(save({ revision: 1 })).rejects.toMatchObject({ code: '40001' });
  const changed = await save({ revision: 1, assets: [{ id: asset, asset_type: 'vehicle' }] });
  expect(changed.rows[0].result).toMatchObject({ revision: 2 });
  await db.query(`update public.leads set primary_coverage='Auto' where id=$1`, [lead]);
  await expect(save({ revision: 2, assets: [{ id: asset, asset_type: 'vehicle' }] })).rejects.toMatchObject({ code: '40001' });
  await db.query(`update public.leads set agent_user_id=null where id=$1`, [lead]);
  await expect(save({ revision: 2 })).rejects.toMatchObject({ code: 'P0002' });
});
it('checks account scope inside the write and retains unrelated evidence decisions', async () => {
  await save({ accountScope: 'none', visible: false });
  await db.query(`insert into public.client_assets(id,lead_id,client_id,asset_type) values($1,$2,$3,'vehicle')`, [asset, lead, account]);
  const stillHidden = await save({ accountScope: 'none', visible: false, revision: 1 });
  expect(stillHidden.rows[0].result.revision).toBe(2);
  await db.query(`update public.clients set agent_user_id=null where id=$1`, [account]);
  await expect(save({ revision: 2 })).rejects.toMatchObject({ code: '40001' });
});
it('tracks both old and new asset owners and restricts the transactional API', async () => {
  const secondAccount = '55555555-5555-4555-8555-555555555555';
  await db.query('insert into public.clients(id) values($1)', [secondAccount]);
  await db.query(`insert into public.client_assets(id,lead_id,client_id,asset_type) values($1,$2,$3,'vehicle')`, [asset, lead, account]);
  await db.query(`update public.client_assets set lead_id=null,client_id=$1 where id=$2`, [secondAccount, asset]);
  await db.query(`delete from public.client_assets where id=$1`, [asset]);
  const locks = await db.query<{ subject_id: string; revision: number }>(
    `select subject_id,revision::int from public.lead_opportunity_evidence_locks order by subject_id`);
  expect(locks.rows).toEqual([{ subject_id: lead, revision: 2 }, { subject_id: account, revision: 2 },
    { subject_id: secondAccount, revision: 2 }]);
  const grants = await db.query<{ direct: boolean; service: boolean }>(`select
    has_function_privilege('authenticated','public.save_lead_opportunity_decision(uuid,uuid,text,text,text[],jsonb,boolean,jsonb,text,text,text,text,integer)','execute') as direct,
    has_function_privilege('service_role','public.save_lead_opportunity_decision(uuid,uuid,text,text,text[],jsonb,boolean,jsonb,text,text,text,text,integer)','execute') as service`);
  expect(grants.rows[0]).toEqual({ direct: false, service: true });
});
it('rechecks asset ownership against the locked lead before recording evidence', async () => {
  const secondAccount = '55555555-5555-4555-8555-555555555555';
  await db.query('insert into public.clients(id) values($1)', [secondAccount]);
  await expect(db.query(`insert into public.client_assets(id,lead_id,client_id,asset_type)
    values($1,$2,$3,'vehicle')`, [asset, lead, secondAccount])).rejects.toMatchObject({ code: '23514' });
  await db.query(`insert into public.client_assets(id,lead_id,asset_type) values($1,$2,'vehicle')`, [asset, lead]);
  const rows = await db.query<{ client_id: string }>('select client_id from public.client_assets where id=$1', [asset]);
  expect(rows.rows[0].client_id).toBe(account);
});
it('allows permanent lead erasure and removes decision history and lock records', async () => {
  await db.query(`insert into public.client_assets(id,lead_id,client_id,asset_type) values($1,$2,$3,'vehicle')`, [asset, lead, account]);
  await save({ assets: [{ id: asset, asset_type: 'vehicle' }] });
  await db.query('delete from public.leads where id=$1', [lead]);
  const afterLead = await db.query<{ decisions: number; history: number; lead_locks: number; assets: number }>(`select
    (select count(*)::int from public.lead_opportunity_decisions) as decisions,
    (select count(*)::int from public.lead_opportunity_decision_history) as history,
    (select count(*)::int from public.lead_opportunity_evidence_locks where subject_type='lead') as lead_locks,
    (select count(*)::int from public.client_assets) as assets`);
  expect(afterLead.rows[0]).toEqual({ decisions: 0, history: 0, lead_locks: 0, assets: 1 });
  await db.query('delete from public.clients where id=$1', [account]);
  const afterAccount = await db.query<{ count: number }>('select count(*)::int from public.lead_opportunity_evidence_locks');
  expect(afterAccount.rows[0].count).toBe(0);
});
it('preserves decision history and reopens reviews when leads with matching decisions merge', async () => {
  const absorbed = '77777777-7777-4777-8777-777777777777';
  const second = '88888888-8888-4888-8888-888888888888';
  await db.query(`insert into public.leads(id,status) values($1,'new'),($2,'new')`, [absorbed, second]);
  await save();
  await db.query(`insert into public.lead_opportunity_decisions(lead_id,suggestion_type,evidence_key,disposition,notes,updated_by)
    values($1,'personal_auto',repeat('b',64),'outside_coverage','Other lead review',$2),
      ($1,'property',repeat('c',64),'reviewed','Property review',$2)`, [absorbed, actor]);
  await db.query(`insert into public.lead_opportunity_decisions(lead_id,suggestion_type,evidence_key,disposition,notes,updated_by)
    values($1,'personal_auto',repeat('d',64),'reviewed','Second lead review',$2)`, [second, actor]);
  await db.query('update public.lead_opportunity_decisions set lead_id=$1 where lead_id=any($2::uuid[])', [lead, [absorbed, second]]);
  const decisions = await db.query<{ suggestion_type: string; invalidated: boolean; revision: number }>(`select suggestion_type,
    invalidated_by_merge_at is not null as invalidated, revision from public.lead_opportunity_decisions
    where lead_id=$1 order by suggestion_type`, [lead]);
  expect(decisions.rows).toEqual([{ suggestion_type: 'personal_auto', invalidated: true, revision: 3 },
    { suggestion_type: 'property', invalidated: true, revision: 2 }]);
  const history = await db.query<{ notes: string }>(`select snapshot->>'notes' as notes
    from public.lead_opportunity_decision_history where snapshot->>'lead_id'=$1 order by id`, [absorbed]);
  expect(history.rows).toEqual([{ notes: 'Other lead review' }, { notes: 'Property review' }]);
  const secondHistory = await db.query<{ notes: string }>(`select snapshot->>'notes' as notes
    from public.lead_opportunity_decision_history where snapshot->>'lead_id'=$1`, [second]);
  expect(secondHistory.rows).toEqual([{ notes: 'Second lead review' }]);
  const savedAgain = await save({ revision: 3 });
  expect(savedAgain.rows[0].result.revision).toBe(4);
  const status = await db.query<{ invalidated: boolean }>(`select invalidated_by_merge_at is not null as invalidated
    from public.lead_opportunity_decisions where lead_id=$1 and suggestion_type='personal_auto'`, [lead]);
  expect(status.rows[0].invalidated).toBe(false);
});
afterEach(async () => { await db.close(); });

it('audits lead decisions, increments revisions and denies direct user access', async () => {
  await db.query(`insert into public.lead_opportunity_decisions(lead_id,suggestion_type,evidence_key,disposition,updated_by)
    values($1,'personal_auto',repeat('a',64),'reviewed',$2)`, [lead, actor]);
  await db.query(`update public.lead_opportunity_decisions set disposition='outside_coverage' where lead_id=$1`, [lead]);
  const history = await db.query<{ revision: number }>(`select (snapshot->>'revision')::int as revision
    from public.lead_opportunity_decision_history order by id`);
  expect(history.rows).toEqual([{ revision: 1 }, { revision: 2 }]);
  const grants = await db.query<{ direct: boolean; service: boolean }>(`select
    has_table_privilege('authenticated','public.lead_opportunity_decisions','select') as direct,
    has_table_privilege('service_role','public.lead_opportunity_decisions','select') as service`);
  expect(grants.rows[0]).toEqual({ direct: false, service: true });
  await expect(db.query(`update public.lead_opportunity_decisions set disposition='invented' where lead_id=$1`, [lead]))
    .rejects.toMatchObject({ code: '23514' });
});
