const { spawnSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const name = `crm-shared-decisions-test-${randomUUID()}`;
const password = randomBytes(24).toString('hex');
let container = '';
function docker(args, input) {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Docker ${args[0]} failed: ${result.stderr || result.error?.message}`);
  return result.stdout.trim();
}

const schema = `
create role anon; create role authenticated; create role service_role;
create table public.clients(id uuid primary key, agent_user_id uuid, csr_user_id uuid);
create table public.leads(id uuid primary key, account_id uuid references public.clients(id), primary_coverage text,
  line_of_business text, form_payload jsonb, status text, archived_at timestamptz, agent_user_id uuid, csr_user_id uuid);
create table public.client_assets(id uuid primary key, lead_id uuid, client_id uuid, asset_type text, archived_at timestamptz);
create table public.retention_opportunity_decisions(id uuid primary key default gen_random_uuid(), account_id uuid,
  suggestion_type text, revision integer not null default 1, unique(account_id,suggestion_type));
insert into public.clients(id,agent_user_id) values('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222');
insert into public.leads(id,account_id,status,agent_user_id) values('11111111-1111-4111-8111-111111111111',
  '33333333-3333-4333-8333-333333333333','new','22222222-2222-4222-8222-222222222222');
`;
const checks = `
do $$
declare
  actor uuid := '22222222-2222-4222-8222-222222222222';
  lead uuid := '11111111-1111-4111-8111-111111111111';
  account uuid := '33333333-3333-4333-8333-333333333333';
  result jsonb;
begin
  if has_function_privilege('authenticated',
    'public.save_shared_opportunity_decision(uuid,uuid,uuid,text,text,text,text,text,text,integer,integer,integer,text,text)','execute')
    then raise exception 'authenticated users can execute the service-only function'; end if;
  result := public.save_shared_opportunity_decision(lead,account,actor,'assigned','assigned',
    'commercial_auto','commercial_auto',repeat('a',64),repeat('b',64),null,null,null,'qualified','First');
  if (result->>'revision')::int <> 1 then raise exception 'incorrect initial revision'; end if;
  result := public.save_shared_opportunity_decision(lead,account,actor,'assigned','assigned',
    'commercial_auto','commercial_auto',repeat('a',64),repeat('b',64),null,null,1,'follow_up','Second');
  if (result->>'revision')::int <> 2 then raise exception 'incorrect updated revision'; end if;
  if (select count(*) from public.shared_opportunity_decision_history) <> 2 then raise exception 'history was not recorded'; end if;
  begin
    perform public.save_shared_opportunity_decision(lead,account,actor,'assigned','assigned',
      'commercial_auto','commercial_auto',repeat('a',64),repeat('b',64),null,null,1,'reviewed','stale');
    raise exception 'stale revision accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.save_shared_opportunity_decision(lead,account,'44444444-4444-4444-8444-444444444444','assigned','assigned',
      'commercial_auto','commercial_auto',repeat('a',64),repeat('b',64),null,null,2,'reviewed','unauthorized');
    raise exception 'unassigned actor accepted';
  exception when serialization_failure then null; end;
  insert into public.retention_opportunity_decisions(account_id,suggestion_type,revision) values(account,'commercial_auto',1);
  begin
    perform public.save_shared_opportunity_decision(lead,account,actor,'assigned','assigned',
      'commercial_auto','commercial_auto',repeat('a',64),repeat('b',64),null,null,2,'reviewed','conflicting local decision');
    raise exception 'changed local decision accepted';
  exception when serialization_failure then null; end;
  if (select disposition from public.shared_opportunity_decisions) <> 'follow_up' then
    raise exception 'conflicting update changed the shared decision';
  end if;
  insert into public.leads(id,account_id,status,agent_user_id) values(
    '55555555-5555-4555-8555-555555555555',account,'new',actor);
  begin
    perform public.save_shared_opportunity_decision_batch(account,actor,'assigned','assigned',jsonb_build_array(
      jsonb_build_object('lead_id',lead,'lead_type','commercial_auto','account_type','commercial_auto',
        'lead_evidence',repeat('a',64),'account_evidence',repeat('b',64),'account_revision',1,'revision',2),
      jsonb_build_object('lead_id','55555555-5555-4555-8555-555555555555','lead_type','commercial_auto',
        'account_type','commercial_auto','lead_evidence',repeat('c',64),'account_evidence',repeat('b',64),
        'account_revision',1,'revision',99)), 'reviewed','batch');
    raise exception 'stale batch accepted';
  exception when serialization_failure then null; end;
  if (select revision from public.shared_opportunity_decisions where lead_id=lead) <> 2
    or (select count(*) from public.shared_opportunity_decision_history) <> 2 then
    raise exception 'failed batch was not rolled back';
  end if;
  result := public.save_shared_opportunity_decision_batch(account,actor,'assigned','assigned',jsonb_build_array(
    jsonb_build_object('lead_id',lead,'lead_type','commercial_auto','account_type','commercial_auto',
      'lead_evidence',repeat('a',64),'account_evidence',repeat('b',64),'account_revision',1,'revision',2),
    jsonb_build_object('lead_id','55555555-5555-4555-8555-555555555555','lead_type','commercial_auto',
      'account_type','commercial_auto','lead_evidence',repeat('c',64),'account_evidence',repeat('b',64),
      'account_revision',1)), 'reviewed','batch');
  if jsonb_array_length(result) <> 2 or (select count(*) from public.shared_opportunity_decisions where disposition='reviewed') <> 2 then
    raise exception 'batch did not update both linked leads';
  end if;
  update public.shared_opportunity_decisions set lead_id=lead
    where lead_id='55555555-5555-4555-8555-555555555555';
  if (select count(*) from public.shared_opportunity_decisions) <> 1
    or (select invalidated_by_merge_at is null from public.shared_opportunity_decisions where lead_id=lead)
    or (select count(*) from public.shared_opportunity_decision_history) <> 5 then
    raise exception 'merge did not retain both histories and reopen the review';
  end if;
  result := public.save_shared_opportunity_decision(lead,account,actor,'assigned','assigned',
    'commercial_auto','commercial_auto',repeat('a',64),repeat('b',64),null,1,4,'reviewed','After merge');
  if (select invalidated_by_merge_at is not null from public.shared_opportunity_decisions where lead_id=lead) then
    raise exception 'saving a merged review did not clear invalidation';
  end if;
  insert into public.leads(id,account_id,status,agent_user_id) values(
    '66666666-6666-4666-8666-666666666666',account,'new',actor);
  update public.shared_opportunity_decisions set lead_id='66666666-6666-4666-8666-666666666666'
    where lead_id=lead;
  if (select invalidated_by_merge_at is null from public.shared_opportunity_decisions
      where lead_id='66666666-6666-4666-8666-666666666666') then
    raise exception 'moving an unopposed decision did not reopen the review';
  end if;
end $$;
`;

async function main() {
  try {
    container = docker(['run', '-d', '--rm', '--pull=never', '--name', name, '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:17-alpine']);
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (spawnSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error('Isolated PostgreSQL did not become ready.');
    const migrations = ['20261216190000_lead_opportunity_decisions.sql', '20261216200000_shared_opportunity_decisions.sql']
      .map((file) => fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'supabase', 'migrations', file), 'utf8'));
    docker(['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
      [schema, ...migrations, checks].join('\n'));
    console.log('Isolated shared-decision database checks passed.');
  } finally {
    if (container) docker(['stop', container]);
  }
}
main().catch((error) => { console.error(error.message.replaceAll(password, '[redacted]')); process.exitCode = 1; });
