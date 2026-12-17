const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');

const name = `crm-lead-lock-test-${randomUUID()}`;
const password = randomBytes(24).toString('hex');
let container = '';
let db;
function docker(args, input) {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Docker ${args[0]} failed: ${result.stderr || result.error?.message}`);
  return result.stdout.trim();
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
async function waitForBlockedQuery(prefix) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const rows = await db.$queryRawUnsafe(`select count(*)::int as count from pg_stat_activity
      where pid<>pg_backend_pid() and state='active' and wait_event_type='Lock' and lower(query) like $1`, `${prefix}%`);
    if (rows[0].count > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Query did not reach its expected lock wait: ${prefix}`);
}

const schema = `
create role anon; create role authenticated; create role service_role;
create table public.clients(id uuid primary key, agent_user_id uuid, csr_user_id uuid, last_activity_at timestamptz);
create table public.leads(id uuid primary key, account_id uuid references public.clients(id) on delete set null,
  primary_coverage text, line_of_business text, form_payload jsonb, status text, archived_at timestamptz,
  agent_user_id uuid, csr_user_id uuid, last_activity_at timestamptz);
create table public.client_assets(id uuid primary key, lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete cascade, asset_type text, archived_at timestamptz);
create function public.workspace_prepare_owned_record() returns trigger language plpgsql as $$
declare linked_id uuid;
begin
  if new.lead_id is not null then
    select account_id into linked_id from public.leads where id=new.lead_id;
    if new.client_id is not null and linked_id is distinct from new.client_id then raise exception 'ownership mismatch'; end if;
    new.client_id:=coalesce(linked_id,new.client_id);
  end if;
  return new;
end $$;
create trigger workspace_prepare_asset before insert or update on public.client_assets
  for each row execute function public.workspace_prepare_owned_record();
create function public.workspace_audit_asset() returns trigger language plpgsql as $$
begin
  if new.lead_id is not null then update public.leads set last_activity_at=clock_timestamp() where id=new.lead_id; end if;
  if new.client_id is not null then update public.clients set last_activity_at=clock_timestamp() where id=new.client_id; end if;
  return null;
end $$;
create trigger workspace_audit_asset after insert or update on public.client_assets
  for each row execute function public.workspace_audit_asset();
create function public.workspace_sync_account_link() returns trigger language plpgsql as $$
begin
  if new.account_id is not null and old.account_id is distinct from new.account_id then
    update public.client_assets set client_id=new.account_id where lead_id=new.id;
  end if;
  return null;
end $$;
create trigger workspace_sync_account_link after update of account_id on public.leads
  for each row execute function public.workspace_sync_account_link();
insert into public.clients(id,agent_user_id) values('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222');
insert into public.leads(id,account_id,primary_coverage,line_of_business,status,agent_user_id)
values('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','Home','personal','new','22222222-2222-4222-8222-222222222222');
`;
const lead = '11111111-1111-4111-8111-111111111111';
const account = '33333333-3333-4333-8333-333333333333';
const actor = '22222222-2222-4222-8222-222222222222';
const asset = '44444444-4444-4444-8444-444444444444';
const snapshot = JSON.stringify({ account_id: account, primary_coverage: 'Home', line_of_business: 'personal', form_payload: null });
const save = `select public.save_lead_opportunity_decision(
  $1::uuid,$2::uuid,'assigned','assigned',array['new'],$3::jsonb,true,$4::jsonb,
  'personal_auto',repeat('a',64),'reviewed','',$5::integer)`;

async function testLocks() {
  const locked = deferred(), proceed = deferred();
  const decision = db.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('select id from public.leads where id=$1::uuid for no key update', lead);
    locked.resolve();
    await proceed.promise;
    return tx.$queryRawUnsafe(save, lead, actor, snapshot, '[]', null);
  }, { timeout: 20000 });
  await locked.promise;
  const writing = db.$transaction((tx) => tx.$executeRawUnsafe(
    `insert into public.client_assets(id,lead_id,client_id,asset_type) values($1::uuid,$2::uuid,$3::uuid,'vehicle')`,
    asset, lead, account), { timeout: 20000 });
  const both = Promise.allSettled([decision, writing]);
  try { await waitForBlockedQuery('insert into public.client_assets'); } finally { proceed.resolve(); }
  const outcomes = await both;
  assert.ok(outcomes.every((result) => result.status === 'fulfilled'), 'Decision-first and asset-write transactions must complete.');

  const inserted = deferred(), commit = deferred();
  const firstWrite = db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`insert into public.client_assets(id,lead_id,client_id,asset_type)
      values($1::uuid,$2::uuid,$3::uuid,'vehicle')`, '66666666-6666-4666-8666-666666666666', lead, account);
    inserted.resolve();
    await commit.promise;
  }, { timeout: 20000 });
  await inserted.promise;
  const staleDecision = db.$transaction((tx) => tx.$queryRawUnsafe(save, lead, actor, snapshot,
    JSON.stringify([{ id: asset, asset_type: 'vehicle' }]), 1), { timeout: 20000 });
  const staleResults = Promise.allSettled([firstWrite, staleDecision]);
  try { await waitForBlockedQuery('select public.save_lead_opportunity_decision'); } finally { commit.resolve(); }
  const [writeResult, staleResult] = await staleResults;
  assert.equal(writeResult.status, 'fulfilled');
  assert.equal(staleResult.status, 'rejected');
  assert.equal(staleResult.reason.meta?.code, '40001');
}

async function testLinking() {
  const newLead = '55555555-5555-4555-8555-555555555555';
  const newAsset = '77777777-7777-4777-8777-777777777777';
  await db.$executeRawUnsafe(`insert into public.leads(id,status) values($1::uuid,'new')`, newLead);
  const linked = deferred(), finishLink = deferred();
  const linking = db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`update public.leads set account_id=$1::uuid where id=$2::uuid`, account, newLead);
    linked.resolve();
    await finishLink.promise;
  }, { timeout: 20000 });
  await linked.promise;
  const writing = db.$transaction((tx) => tx.$executeRawUnsafe(`insert into public.client_assets(id,lead_id,asset_type)
    values($1::uuid,$2::uuid,'vehicle')`, newAsset, newLead), { timeout: 20000 });
  const both = Promise.allSettled([linking, writing]);
  try { await waitForBlockedQuery('insert into public.client_assets'); } finally { finishLink.resolve(); }
  assert.ok((await both).every((result) => result.status === 'fulfilled'));
  const rows = await db.$queryRawUnsafe('select client_id::text from public.client_assets where id=$1::uuid', newAsset);
  assert.equal(rows[0].client_id, account);

  const thirdLead = '88888888-8888-4888-8888-888888888888';
  const thirdAsset = '99999999-9999-4999-8999-999999999999';
  await db.$executeRawUnsafe(`insert into public.leads(id,status) values($1::uuid,'new')`, thirdLead);
  const inserted = deferred(), finishAsset = deferred();
  const firstWrite = db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`insert into public.client_assets(id,lead_id,asset_type)
      values($1::uuid,$2::uuid,'vehicle')`, thirdAsset, thirdLead);
    inserted.resolve();
    await finishAsset.promise;
  }, { timeout: 20000 });
  await inserted.promise;
  const secondLink = db.$transaction((tx) => tx.$executeRawUnsafe(
    `update public.leads set account_id=$1::uuid where id=$2::uuid`, account, thirdLead), { timeout: 20000 });
  const linkedResults = Promise.allSettled([firstWrite, secondLink]);
  try { await waitForBlockedQuery('update public.leads set account_id'); } finally { finishAsset.resolve(); }
  assert.ok((await linkedResults).every((result) => result.status === 'fulfilled'));
  const linkedRows = await db.$queryRawUnsafe('select client_id::text from public.client_assets where id=$1::uuid', thirdAsset);
  assert.equal(linkedRows[0].client_id, account);
}

async function main() {
  try {
    container = docker(['run', '-d', '--rm', '--pull=never', '--name', name, '-e', `POSTGRES_PASSWORD=${password}`,
      '-p', '127.0.0.1::5432', 'postgres:17-alpine']);
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (spawnSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error('Isolated PostgreSQL did not become ready.');
    const port = docker(['port', container, '5432']).match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    if (!port) throw new Error('Could not resolve the isolated PostgreSQL port.');
    const migration = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'supabase', 'migrations',
      '20261216190000_lead_opportunity_decisions.sql'), 'utf8');
    docker(['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], `${schema}\n${migration}`);
    db = new PrismaClient({ datasources: { db: {
      url: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres?connection_limit=8`,
    } } });
    await testLocks();
    await testLinking();
    console.log('Isolated PostgreSQL decision and lead-link concurrency checks passed.');
  } finally {
    if (db) await db.$disconnect();
    if (container) docker(['stop', container]);
  }
}
main().catch((error) => { console.error(error.message.replaceAll(password, '[redacted]')); process.exitCode = 1; });
