const { spawnSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const name = `crm-agency-information-test-${randomUUID()}`;
const password = randomBytes(24).toString('hex');
let container = '';
function docker(args, input) {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Docker ${args[0]} failed: ${result.stderr || result.error?.message}`);
  return result.stdout.trim();
}
const setup = `
create role anon; create role authenticated; create role service_role;
create table public.agency_members(user_id uuid primary key, role text, active boolean);
create function public.team_has_permission(uuid,text,text) returns boolean language sql as $$ select $1 is not null $$;
insert into public.agency_members values
 ('11111111-1111-4111-8111-111111111111','owner',true),
 ('22222222-2222-4222-8222-222222222222','admin',true),
 ('33333333-3333-4333-8333-333333333333','agent',true),
 ('44444444-4444-4444-8444-444444444444','admin',false);
`;
const checks = `
do $$
declare
 owner_id uuid := '11111111-1111-4111-8111-111111111111';
 admin_id uuid := '22222222-2222-4222-8222-222222222222';
 details jsonb := '{"address":"Address","email":"a@example.invalid","naic":"","ein":"private","license":"","phone":"","alternate_phone":"","websites":""}';
begin
 if has_table_privilege('authenticated','public.agency_information','select')
   or has_function_privilege('authenticated','public.save_agency_information(uuid,jsonb,integer)','execute')
   then raise exception 'agency information is exposed to authenticated users'; end if;
 if public.save_agency_information(owner_id,details,0) <> 1 then raise exception 'insert failed'; end if;
 if public.save_agency_information(admin_id,details,1) <> 2 then raise exception 'admin update failed'; end if;
 begin
   perform public.save_agency_information(owner_id,details,1);
   raise exception 'stale revision accepted';
 exception when serialization_failure then null; end;
 begin
   perform public.save_agency_information('33333333-3333-4333-8333-333333333333',details,2);
   raise exception 'agent was authorized';
 exception when insufficient_privilege then null; end;
 begin
   perform public.save_agency_information('44444444-4444-4444-8444-444444444444',details,2);
   raise exception 'inactive admin was authorized';
 exception when insufficient_privilege then null; end;
 begin
   perform public.save_agency_information(owner_id,details || '{"unexpected":"x"}'::jsonb,2);
   raise exception 'unexpected field accepted';
 exception when invalid_parameter_value then null; end;
 if (select revision from public.agency_information) <> 2 then raise exception 'rejected update modified data'; end if;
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
    const migration = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'supabase', 'migrations', '20261217040000_agency_information.sql'), 'utf8');
    docker(['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], [setup, migration, checks].join('\n'));
    console.log('Isolated agency information database checks passed.');
  } finally {
    if (container) docker(['stop', container]);
  }
}
main().catch((error) => { console.error(error.message.replaceAll(password, '[redacted]')); process.exitCode = 1; });
