const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..', '..');
const read = (...parts) => readFileSync(path.join(root, ...parts), 'utf8');
const migration = (name) => read('supabase', 'migrations', name);
const extract = (source, startText) => {
  const start = source.indexOf(startText);
  const end = source.indexOf('\n$$;', start);
  if (start < 0 || end < 0) throw new Error(`Missing function: ${startText}`);
  return source.slice(start, end + 4);
};
const base = migration('20261105180000_custom_workflow_events.sql');
const website = migration('20261130190000_website_workflow_actions.sql');
const bootstrap = `
create role anon; create role authenticated; create role service_role;
create table agency_members(user_id uuid primary key,active boolean,role text);
create function team_has_permission(p_user uuid,p_permission text,p_scope text) returns boolean language sql stable as $$
  select exists(select 1 from agency_members where user_id=p_user and active and role in ('owner','agent'))
$$;
create table leads(id uuid primary key,full_name text,email text,status text,archived_at timestamptz,account_id uuid,form_payload jsonb,created_at timestamptz default now());
create table clients(id uuid primary key,full_name text,email text,created_at timestamptz default now());
create table personal_applicants(lead_id uuid,account_id uuid,dob date);
create table lead_tags(lead_id uuid,tag text);
create table client_tags(client_id uuid,tag text);
create table marketing_email_consents(email text,revoked_at timestamptz);
create table record_contact_preferences(lead_id uuid,client_id uuid,do_not_contact boolean);
create table outreach_opt_outs(email text);
create table email_suppressions(email text);
create table lead_intake_events(id uuid,dismissed_at timestamptz,handled_at timestamptz,lead_id uuid,snapshot jsonb,received_at timestamptz);
create table workflow_rules(id uuid primary key,trigger_type text,action_type text,active boolean,active_since timestamptz,
  created_at timestamptz,revision integer,definition jsonb,owner_id uuid);
create table workflow_rule_versions(rule_id uuid,revision integer,recorded_at timestamptz);
create table workflow_events(id uuid primary key default gen_random_uuid(),event_key text unique,event_type text,source_table text,
  source_id uuid,occurred_at timestamptz,context jsonb);
create table workflow_executions(id uuid primary key default gen_random_uuid(),event_id uuid,rule_id uuid,rule_revision integer,
  definition jsonb,owner_id uuid,status text,backlog_pending boolean default false,claimed_at timestamptz,finished_at timestamptz,error text);
create function workflow_source_context(p_table text,p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object('target_type','lead','target_id',id,'lead_id',id,'client_id',account_id,
    'source','','stage','','status',status,'line','','assignee',null,'email',email) from leads where id=p_id
$$;
create function workflow_matches(jsonb,jsonb) returns boolean language sql immutable as $$ select true $$;
create function workflow_builtin_owns(workflow_events,jsonb) returns boolean language sql stable as $$ select false $$;
create function workflow_execution_context(p_job workflow_executions) returns jsonb language plpgsql stable as $$
declare event workflow_events; context jsonb;
begin
  select * into event from workflow_events where id=p_job.event_id;
  context:=workflow_source_context(event.source_table,event.source_id);
  if context is null or not workflow_matches(p_job.definition,context)
    or not exists(select 1 from workflow_rules where id=p_job.rule_id and active)
    or not exists(select 1 from agency_members where user_id=p_job.owner_id and active and role='owner') then return null; end if;
  return context;
end $$;
create function queue_workflow_event(text,text,uuid,text,timestamptz) returns uuid language sql as $$ select null::uuid $$;
create function workflow_backlog_candidates_before_website(uuid)
returns table(event_type text,source_table text,source_id uuid,context jsonb) language sql as $$ select null::text,null::text,null::uuid,null::jsonb where false $$;
create function workflow_backlog_candidates(uuid)
returns table(event_type text,source_table text,source_id uuid,context jsonb) language sql as $$ select null::text,null::text,null::uuid,null::jsonb where false $$;
create function preview_automation_job_before_website(text) returns jsonb language sql as $$ select '{"records":0}'::jsonb $$;
create function preview_automation_job(text) returns jsonb language sql as $$ select '{"records":0}'::jsonb $$;
`;
const validator = extract(base, 'create function validate_workflow_definition(');
const websiteValidator = `alter function public.validate_workflow_definition(jsonb) rename to validate_workflow_definition_v1;\n`
  + extract(website, 'create function public.validate_workflow_definition(');
const executionContext = extract(website, 'create or replace function public.workflow_execution_context(');
const sourceContext = extract(base, 'create function workflow_source_context(').replace('create function', 'create or replace function');
const name = `crm-lead-email-test-${randomUUID()}`;
const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', windowsHide: true });

async function main() {
  const started = docker('run', '--rm', '-d', '--network', 'none', '--name', name,
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17-alpine');
  if (started.status !== 0) throw new Error(`Could not start isolated PostgreSQL: ${started.stderr}`);
  try {
    let ready = false;
    for (let count = 0; count < 60; count++) {
      if (docker('exec', name, 'pg_isready', '-U', 'postgres').status === 0) { ready = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!ready) throw new Error('Isolated PostgreSQL did not start.');
    const sql = [bootstrap, sourceContext, validator, websiteValidator, executionContext, migration('20261211100000_workflow_latest_template.sql'),
      migration('20261211110000_lead_email_workflows.sql'), read('supabase', 'tests', 'lead_email_workflows.sql'),
      migration('20261211120000_scheduled_email_workflows.sql'), read('supabase', 'tests', 'scheduled_email_workflows.sql'),
      migration('20261211130000_workflow_website_email_policy.sql'), read('supabase', 'tests', 'workflow_website_email_policy.sql')].join('\n');
    const result = spawnSync('docker', ['exec', '-i', name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'],
      { input: sql, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(`Email workflow database test failed:\n${result.stderr}`);
    console.log('Lead and scheduled email workflow database tests passed in isolated PostgreSQL.');
  } finally {
    const stopped = docker('stop', name);
    if (stopped.status !== 0) throw new Error(`Could not stop the isolated test container: ${stopped.stderr}`);
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
