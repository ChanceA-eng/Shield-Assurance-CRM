const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..', '..');
const migration = (name) => readFileSync(path.join(root, 'supabase', 'migrations', name), 'utf8');
const placement = migration('20261102210000_policy_placement_workspace.sql');
const start = placement.indexOf('create function public.attach_placement_document(');
const end = placement.indexOf('\n$$;', start);
if (start < 0 || end < 0) throw new Error('The placement attachment function could not be located.');
const attach = placement.slice(start, end + 4);
const name = `quote-intake-test-${randomUUID()}`;
const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', windowsHide: true });

const bootstrap = `
create role anon; create role authenticated; create role service_role;
create table public.clients(id uuid primary key, full_name text);
create table public.leads(id uuid primary key, account_id uuid references public.clients(id));
create table public.client_files(id uuid primary key,client_id uuid references public.clients(id),file_name text,status text,metadata jsonb);
`;
const placements = `
create table public.placement_documents(
  id uuid primary key default gen_random_uuid(),policy_id uuid,quote_id uuid references public.quote_options(id),
  file_id uuid references public.client_files(id),file_snapshot jsonb,added_by text,added_at timestamptz default now(),
  unique(policy_id,file_id),unique(quote_id,file_id)
);
${attach}
`;
const fixtures = `
do $$
declare account uuid:=gen_random_uuid(); lead uuid:=gen_random_uuid(); file1 uuid:=gen_random_uuid();
  file2 uuid:=gen_random_uuid(); file3 uuid:=gen_random_uuid(); job jsonb; claimed jsonb; reclaimed jsonb;
  jobid uuid; lease uuid; quoteid uuid:=gen_random_uuid(); blocked boolean;
begin
  insert into public.clients values(account,'Synthetic account');
  insert into public.leads values(lead,account);
  insert into public.client_files values
    (file1,account,'synthetic.txt','stored','{"source_kind":"stored","storage":{"path":"synthetic"}}'),
    (file2,account,'synthetic2.txt','stored','{"source_kind":"stored","storage":{"path":"synthetic2"}}'),
    (file3,account,'synthetic3.txt','stored','{"source_kind":"stored","storage":{"path":"synthetic3"}}');
  job:=public.enqueue_quote_intake(account,lead,file1,'Test agent');
  jobid:=(job->>'id')::uuid;
  if (public.enqueue_quote_intake(account,lead,file1,'Test agent')->>'id')::uuid <> jobid then
    raise exception 'Enqueue was not idempotent.';
  end if;
  blocked:=false;
  begin perform public.claim_document_deletion(account,file1); exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Quote source deletion was not blocked.'; end if;
  claimed:=public.claim_quote_intake(); lease:=(claimed->>'lease_id')::uuid;
  if (claimed->>'id')::uuid <> jobid or claimed->>'state'<>'processing' then raise exception 'Claim failed.'; end if;
  if not public.renew_quote_intake(jobid,lease) then raise exception 'A valid quote lease was not renewed.'; end if;
  blocked:=false;
  begin perform public.finish_quote_intake(jobid,lease,null,null); exception when invalid_parameter_value then blocked:=true; end;
  if not blocked then raise exception 'Null result was accepted.'; end if;
  perform public.finish_quote_intake(jobid,lease,jsonb_build_array(jsonb_build_object(
    'quote_id',quoteid,'quote',jsonb_build_object('carrier','Synthetic carrier','line_of_business','Auto','premium',100,
      'effective_date','2027-01-01','expiration_date','2028-01-01','limits','Limit','deductibles','Deductible'))),null);
  if not exists(select 1 from public.quote_options where id=quoteid and client_id=account and status='draft') then
    raise exception 'Draft quote was not created.';
  end if;
  if not exists(select 1 from public.placement_documents where quote_id=quoteid and file_id=file1) then
    raise exception 'Original was not linked atomically.';
  end if;
  blocked:=false;
  begin perform public.finish_quote_intake(jobid,lease,'[]'::jsonb,null); exception when serialization_failure then blocked:=true; end;
  if not blocked then raise exception 'A completed lease was accepted twice.'; end if;
  job:=public.enqueue_quote_intake(account,null,file2,'Test agent'); jobid:=(job->>'id')::uuid;
  claimed:=public.claim_quote_intake(); lease:=(claimed->>'lease_id')::uuid;
  update public.quote_intake_jobs set lease_until=now()-interval '1 second' where id=jobid;
  reclaimed:=public.claim_quote_intake();
  if reclaimed->>'lease_id'=lease::text then raise exception 'Expired lease was not replaced.'; end if;
  if public.renew_quote_intake(jobid,lease) then raise exception 'An expired lease was renewed.'; end if;
  if not public.renew_quote_intake(jobid,(reclaimed->>'lease_id')::uuid) then raise exception 'The replacement lease was not renewed.'; end if;
  blocked:=false;
  begin perform public.finish_quote_intake(jobid,lease,'[]'::jsonb,null); exception when serialization_failure then blocked:=true; end;
  if not blocked then raise exception 'Expired worker could overwrite a later attempt.'; end if;
  perform public.finish_quote_intake(jobid,(reclaimed->>'lease_id')::uuid,'[{"quote":null}]'::jsonb,null);
  if (select count(*) from public.quote_options)<>1 then raise exception 'Incomplete extraction created a quote.'; end if;
  job:=public.enqueue_quote_intake(account,null,file3,'Test agent'); jobid:=(job->>'id')::uuid;
  claimed:=public.claim_quote_intake();
  update public.quote_intake_jobs set attempts=3,lease_until=now()-interval '1 second' where id=jobid;
  perform public.claim_quote_intake();
  if not exists(select 1 from public.quote_intake_jobs where id=jobid and state='failed' and error_code='worker_interrupted') then
    raise exception 'Repeated interruption did not become visible.';
  end if;
  if has_table_privilege('authenticated','public.quote_intake_jobs','select') then
    raise exception 'Authenticated users can bypass account-scoped quote access.';
  end if;
end;
$$;
`;

async function main() {
  const started = docker('run', '--rm', '-d', '--network', 'none', '--name', name,
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17-alpine');
  if (started.status !== 0) throw new Error('Could not start the isolated quote test database.');
  try {
    let ready = false;
    for (let count = 0; count < 60; count++) {
      if (docker('exec', name, 'pg_isready', '-U', 'postgres').status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!ready) throw new Error('The isolated quote test database did not start.');
    const sql = [bootstrap, migration('20261102170000_manual_quote_options.sql'), placements,
      migration('20261204010000_quote_document_intake.sql'), migration('20261204020000_quote_intake_lease_renewal.sql'), fixtures].join('\n');
    const result = spawnSync('docker', ['exec', '-i', name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'],
      { input: sql, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(`Synthetic quote database verification failed:\n${result.stderr}`);
    console.log('Quote queue, leases, source retention, draft creation and authorization verified in an isolated database.');
  } finally {
    const stopped = docker('stop', name);
    if (stopped.status !== 0) throw new Error('The isolated quote test container could not be stopped.');
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
