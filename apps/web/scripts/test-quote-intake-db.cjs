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
create table public.policy_confirmation_evidence(policy_id uuid primary key,request_id uuid unique,confirmation jsonb,recorded_by text);
create table public.policy_issue_operations(request_id uuid primary key);
create function public.issue_policy_with_assets_atomic(uuid,uuid,uuid,jsonb,uuid[],uuid,timestamptz)
returns jsonb language sql as $$ select jsonb_build_object('policy',jsonb_build_object('id',$4->>'id'),'created',true) $$;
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
  jobid uuid; lease uuid; quoteid uuid:=gen_random_uuid(); policyid uuid:=gen_random_uuid(); requestid uuid:=gen_random_uuid(); blocked boolean;
  evidence jsonb:=jsonb_build_object('confirmed_on','2020-01-01','reference','Synthetic confirmation','attested',true,
    'reviewed_details',jsonb_build_object('coverage_limits','Synthetic limit','vehicles','Synthetic vehicle'));
begin
  insert into public.clients values(account,'Synthetic account');
  insert into public.leads values(lead,account);
  perform public.record_policy_placement_atomic(requestid,account,null,jsonb_build_object('id',policyid),'{}'::uuid[],evidence,'Test agent');
  perform public.record_policy_placement_atomic(requestid,account,null,jsonb_build_object('id',policyid),'{}'::uuid[],evidence,'Test agent');
  if (select confirmation->'reviewed_details'->>'vehicles' from public.policy_confirmation_evidence where policy_id=policyid) <> 'Synthetic vehicle' then
    raise exception 'Reviewed policy details were not saved with the policy.'; end if;
  blocked:=false;
  begin perform public.record_policy_placement_atomic(requestid,account,null,jsonb_build_object('id',policyid),'{}'::uuid[],
    jsonb_set(evidence,'{reviewed_details,vehicles}','"Changed"'::jsonb),'Test agent'); exception when unique_violation then blocked:=true; end;
  if not blocked then raise exception 'Policy retry accepted changed reviewed details.'; end if;
  blocked:=false;
  begin perform public.record_policy_placement_atomic(gen_random_uuid(),account,null,jsonb_build_object('id',gen_random_uuid()),'{}'::uuid[],
    jsonb_set(evidence,'{reviewed_details}','{"unexpected":"value"}'::jsonb),'Test agent'); exception when invalid_parameter_value then blocked:=true; end;
  if not blocked then raise exception 'Unsupported reviewed policy details were accepted.'; end if;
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
  if exists(select 1 from public.quote_options where id=quoteid) then
    raise exception 'Unreviewed extraction created a quote.';
  end if;
  blocked:=false;
  begin perform public.mark_insurance_intake_reviewed(account,jobid,0,quoteid); exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Review was marked before saving the quote.'; end if;
  insert into public.quote_options(id,client_id,carrier,line_of_business,premium,status,created_by,updated_by)
    values(quoteid,account,'Synthetic carrier','Auto',100,'draft','Test agent','Test agent');
  perform public.attach_placement_document(account,null,quoteid,file1,'Test agent');
  if not public.mark_insurance_intake_reviewed(account,jobid,0,quoteid) then
    raise exception 'Saved quote review failed.';
  end if;
  perform public.mark_insurance_intake_reviewed(account,jobid,0,quoteid);
  if (select reviewed_sources from public.quote_intake_jobs where id=jobid) <> array[0] then
    raise exception 'Review was not idempotent.'; end if;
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
  job:=public.enqueue_insurance_intake(account,null,file3,'Test agent','policy'); jobid:=(job->>'id')::uuid;
  if job->>'purpose' <> 'policy' then raise exception 'Policy purpose was not retained.'; end if;
  blocked:=false;
  begin perform public.enqueue_insurance_intake(account,null,file3,'Test agent',null); exception when invalid_parameter_value then blocked:=true; end;
  if not blocked then raise exception 'Null purpose was accepted.'; end if;
  blocked:=false;
  begin perform public.enqueue_insurance_intake(account,null,file3,'Test agent','quote'); exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'An existing job changed purpose.'; end if;
  claimed:=public.claim_quote_intake();
  perform public.finish_quote_intake(jobid,(claimed->>'lease_id')::uuid,'[{"quote":null}]'::jsonb,null);
  blocked:=false;
  begin perform public.mark_insurance_intake_reviewed(account,jobid,null,policyid); exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Null source index was accepted.'; end if;
  blocked:=false;
  begin perform public.mark_insurance_intake_reviewed(gen_random_uuid(),jobid,0,policyid); exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Wrong account was accepted.'; end if;
  blocked:=false;
  begin perform public.mark_insurance_intake_reviewed(account,jobid,1,policyid); exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Out-of-range source index was accepted.'; end if;
  blocked:=false;
  begin perform public.mark_insurance_intake_reviewed(account,jobid,0,quoteid); exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Wrong policy record was accepted.'; end if;
  insert into public.placement_documents(policy_id,file_id,file_snapshot,added_by) values(policyid,file3,'{}','Test agent');
  perform public.mark_insurance_intake_reviewed(account,jobid,0,policyid);
  perform public.mark_insurance_intake_reviewed(account,jobid,0,policyid);
  if (select reviewed_sources from public.quote_intake_jobs where id=jobid) <> array[0] then
    raise exception 'Policy review was not idempotent.'; end if;
  insert into public.placement_documents(policy_id,file_id,file_snapshot,added_by) values(quoteid,file3,'{}','Test agent');
  blocked:=false;
  begin perform public.mark_insurance_intake_reviewed(account,jobid,0,quoteid); exception when unique_violation then blocked:=true; end;
  if not blocked then raise exception 'A reviewed source was reassigned to another policy.'; end if;
  update public.quote_intake_jobs set state='processing',attempts=3,lease_until=now()-interval '1 second' where id=jobid;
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
      migration('20261204010000_quote_document_intake.sql'), migration('20261204020000_quote_intake_lease_renewal.sql'),
      migration('20261204150000_insurance_intake_review.sql'), fixtures].join('\n');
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
