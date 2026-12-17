const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');

const name = `crm-policy-workflow-test-${randomUUID()}`;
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
async function waitForLock(prefix) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const rows = await db.$queryRawUnsafe(`select count(*)::int count from pg_stat_activity
      where pid<>pg_backend_pid() and state='active' and wait_event_type='Lock' and lower(query) like $1`, `${prefix}%`);
    if (rows[0].count) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Expected lock wait was not observed: ${prefix}`);
}
const actor = '11111111-1111-4111-8111-111111111111';
const agent = '22222222-2222-4222-8222-222222222222';
const account = '33333333-3333-4333-8333-333333333333';
const lead = '44444444-4444-4444-8444-444444444444';
const policy1 = '55555555-5555-4555-8555-555555555555';
const policy2 = '66666666-6666-4666-8666-666666666666';
const schema = `
create role anon; create role authenticated; create role service_role;
create table public.team_permission_catalog(permission text primary key,scopes text[]);
create table public.team_profile_presets(name text,grants jsonb,version int,updated_at timestamptz);
create table public.team_role_bundles(id text,grants jsonb,version int,updated_at timestamptz);
create table public.agency_members(user_id uuid primary key,email text,active boolean,role_title text,
  direct_grants jsonb,team_role_id text,access_version int,updated_at timestamptz,team_name text);
create table public.agency_audit(actor_id uuid,target_id uuid,action text,details jsonb);
create function public.team_has_permission(p_actor uuid,p_permission text,p_scope text) returns boolean language sql as $$
  select exists(select 1 from public.agency_members where user_id=p_actor and active and direct_grants ? p_permission)
$$;
create function public.team_dispatch_allowed(uuid,text) returns boolean language sql as $$ select true $$;
create table public.clients(id uuid primary key,full_name text,agent_user_id uuid,csr_user_id uuid);
create table public.leads(id uuid primary key,status text,archived_at timestamptz,agent_user_id uuid,csr_user_id uuid,full_name text);
create table public.interactions(id uuid,lead_id uuid,client_id uuid,archived_at timestamptz,content text,note_type text,author_name text,created_at timestamptz);
create table public.events(id uuid,related_type text,related_id uuid,client_id uuid,subject text,event_date date,event_time time,status text);
create table public.policies(id uuid primary key,client_id uuid,account_id uuid,effective_date date,renewal_date date,expiration_date date,status text);
create table public.renewal_reviews(policy_id uuid,renewal_term date,status text);
create table public.tasks(id uuid primary key default gen_random_uuid(),subject text,description text,status text,priority text,kind text,
  related_type text,related_id uuid,account_id uuid,assignee text,action_category text,due_date timestamptz,
  updated_at timestamptz not null default clock_timestamp(),updated_by text,created_by_user_id uuid,
  renewal_policy_id uuid,renewal_term date,renewal_canonical boolean default false);
create view public.active_workspace_tasks as select * from public.tasks;
create table public.client_activities(client_id uuid,activity_type text,title text,body text,metadata jsonb,occurred_at timestamptz);
insert into public.agency_members values
  ('${actor}','actor@example.test',true,'CSR','{"leads.view":"assigned"}',null,1,now(),null),
  ('${agent}','agent@example.test',true,'Producer','{"leads.view":"assigned"}',null,1,now(),null);
insert into public.clients(id,full_name,agent_user_id) values ('${account}','Example account','${agent}');
insert into public.leads values ('${lead}','new',null,null,null,'Example lead');
insert into public.policies values
  ('${policy1}','${account}','${account}','2026-01-01','2026-07-01','2026-07-01','active'),
  ('${policy2}','${account}','${account}','2026-01-01','2026-07-01','2026-07-01','active');
`;

async function testConcurrentAssignment() {
  const locked = deferred(), release = deferred();
  const first = db.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(`select public.assign_open_lead($1::uuid,$2::uuid,$3::uuid,1)`, actor, lead, agent);
    locked.resolve();
    await release.promise;
  }, { timeout: 20000 });
  await locked.promise;
  const second = db.$queryRawUnsafe(`select public.assign_open_lead($1::uuid,$2::uuid,$3::uuid,1)`, actor, lead, actor);
  const result = Promise.allSettled([first, second]);
  try { await waitForLock('select public.assign_open_lead'); } finally { release.resolve(); }
  const [a, b] = await result;
  assert.equal(a.status, 'fulfilled');
  assert.equal(b.status, 'rejected');
  assert.equal(b.reason.meta?.code, '40001');
}

async function testConcurrentCheckins() {
  await db.$executeRawUnsafe(`update public.policy_checkin_settings set enabled=true where id=1`);
  const checkpoints = JSON.stringify([{ key: 'personal-45', purpose: 'Review changes', date: '2026-05-17', due_at: '2026-05-17T16:00:00Z' }]);
  const sql = `select public.queue_policy_checkins($1::uuid,$2::uuid,'2026-01-01','2026-07-01','2026-05-17',$3::jsonb,1)`;
  const locked = deferred(), release = deferred();
  const first = db.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(sql, account, policy1, checkpoints);
    locked.resolve();
    await release.promise;
  }, { timeout: 20000 });
  await locked.promise;
  const second = db.$queryRawUnsafe(sql, account, policy2, checkpoints);
  const result = Promise.allSettled([first, second]);
  try { await waitForLock('select public.queue_policy_checkins'); } finally { release.resolve(); }
  assert.ok((await result).every((item) => item.status === 'fulfilled'));
  const rows = await db.$queryRawUnsafe(`select (select count(*)::int from public.policy_checkin_groups where active) groups,
    (select count(*)::int from public.policy_checkin_items) items`);
  assert.deepEqual(rows[0], { groups: 1, items: 2 });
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
    const migrations = ['20261216210000_policy_checkin_workflow.sql', '20261216220000_open_lead_assignment.sql']
      .map((file) => fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'supabase', 'migrations', file), 'utf8'));
    docker(['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], `${schema}\n${migrations.join('\n')}`);
    db = new PrismaClient({ datasources: { db: { url: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres?connection_limit=8` } } });
    await testConcurrentAssignment();
    await testConcurrentCheckins();
    console.log('Isolated PostgreSQL assignment and check-in concurrency checks passed.');
  } finally {
    if (db) await db.$disconnect();
    if (container) docker(['stop', container]);
  }
}
main().catch((error) => { console.error(error.message.replaceAll(password, '[redacted]')); process.exitCode = 1; });
