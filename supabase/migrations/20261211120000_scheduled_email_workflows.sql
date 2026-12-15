begin;

alter function public.validate_workflow_definition(jsonb) rename to validate_workflow_definition_before_scheduled_email;
create function public.validate_workflow_definition(p_definition jsonb)
returns void language plpgsql set search_path=public as $$
declare clean jsonb:=p_definition; schedule jsonb:=p_definition->'schedule'; day_text text; parsed date;
  event text:=p_definition->>'event'; kind text:=p_definition#>>'{action,type}';
begin
  if event in ('schedule.once','schedule.annual','schedule.birthday') or kind='send_scheduled_email' then
    if event is null or event not in ('schedule.once','schedule.annual','schedule.birthday') or kind is distinct from 'send_scheduled_email'
      or jsonb_typeof(schedule) is distinct from 'object'
      or (select array_agg(k order by k) from jsonb_object_keys(schedule) as keys(k)) is distinct from array['date','time']::text[]
      or jsonb_typeof(schedule->'date') is distinct from 'string' or jsonb_typeof(schedule->'time') is distinct from 'string'
      or schedule->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Choose a scheduled email date and Arizona time' using errcode='22023';
    end if;
    day_text:=case when event='schedule.annual' then '2000-'||(schedule->>'date') else schedule->>'date' end;
    if event='schedule.birthday' and day_text<>'' then
      raise exception 'Birthday rules use the recorded birth date' using errcode='22023';
    end if;
    if event<>'schedule.birthday' and (day_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(day_text,4)='0000') then
      raise exception 'Choose a valid scheduled date' using errcode='22023';
    end if;
    if event<>'schedule.birthday' then begin
      parsed:=day_text::date;
      if to_char(parsed,'YYYY-MM-DD')<>day_text then raise exception 'Choose a valid scheduled date' using errcode='22023'; end if;
    exception when datetime_field_overflow or invalid_datetime_format then
      raise exception 'Choose a valid scheduled date' using errcode='22023';
    end; end if;
    clean:=jsonb_set(jsonb_set(clean-'schedule','{event}','"lead.created"'::jsonb),'{action,type}','"send_lead_email"'::jsonb);
  elsif schedule is not null then
    raise exception 'Dates apply only to scheduled email' using errcode='22023';
  end if;
  perform validate_workflow_definition_before_scheduled_email(clean);
end;
$$;
revoke all on function public.validate_workflow_definition_before_scheduled_email(jsonb),public.validate_workflow_definition(jsonb)
  from public,anon,authenticated,service_role;

create table public.workflow_scheduled_runs(
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references public.workflow_rules(id),
  rule_revision integer not null,
  scheduled_at timestamptz not null,
  last_seen timestamptz not null,
  status text not null default 'active' check(status in ('active','completed','expired')),
  unique(rule_id,scheduled_at)
);
create table public.workflow_scheduled_jobs(
  execution_id uuid primary key references public.workflow_executions(id),
  run_id uuid not null references public.workflow_scheduled_runs(id)
);
create index workflow_scheduled_jobs_run on public.workflow_scheduled_jobs(run_id);
alter table public.workflow_scheduled_runs enable row level security;
alter table public.workflow_scheduled_jobs enable row level security;
revoke all on public.workflow_scheduled_runs,public.workflow_scheduled_jobs from public,anon,authenticated;
grant all on public.workflow_scheduled_runs,public.workflow_scheduled_jobs to service_role;

create function public.scheduled_email_workflow_version()
returns integer language sql immutable as $$ select 1 $$;
revoke all on function public.scheduled_email_workflow_version() from public,anon,authenticated,service_role;
grant execute on function public.scheduled_email_workflow_version() to service_role;

create function public.workflow_birthday_date(p_value text)
returns date language plpgsql immutable set search_path=public as $$
declare result date;
begin
  if p_value is null or p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(p_value,4)='0000' then return null; end if;
  begin
    result:=p_value::date;
    if to_char(result,'YYYY-MM-DD')<>p_value then return null; end if;
    return result;
  exception when datetime_field_overflow or invalid_datetime_format then return null;
  end;
end;
$$;
create function public.workflow_contact_birthday(p_table text,p_id uuid)
returns date language sql stable security definer set search_path=public as $$
  with sources as (
    select p.dob from personal_applicants p
      where (p_table='clients' and p.account_id=p_id) or (p_table='leads' and p.lead_id=p_id)
    union all
    select workflow_birthday_date(l.form_payload#>>'{agent_intake,answers,dob}') from leads l
      where (p_table='leads' and l.id=p_id)
        or (p_table='clients' and l.account_id=p_id and lower(btrim(l.email))=(select lower(btrim(c.email)) from clients c where c.id=p_id))
    union all
    select workflow_birthday_date(l.form_payload#>>'{profile,demographics,dob}') from leads l
      where (p_table='leads' and l.id=p_id)
        or (p_table='clients' and l.account_id=p_id and lower(btrim(l.email))=(select lower(btrim(c.email)) from clients c where c.id=p_id))
  )
  select case when count(distinct dob)=1 then min(dob) else null end from sources where dob is not null;
$$;
revoke all on function public.workflow_birthday_date(text),public.workflow_contact_birthday(text,uuid) from public,anon,authenticated,service_role;

create function public.emit_scheduled_email_events_at(p_now timestamptz)
returns jsonb language plpgsql security definer set search_path=public as $$
declare rule workflow_rules; local_day date:=(p_now at time zone 'America/Phoenix')::date; candidate_day date;
  v_scheduled_at timestamptz; v_run_id uuid; total integer:=0; expired_jobs integer:=0; uncertain_jobs integer:=0;
begin
  if p_now is null then raise exception 'A scheduler time is required' using errcode='22023'; end if;
  update workflow_scheduled_runs set status='expired' where status='active' and last_seen<p_now-interval '15 minutes';
  update workflow_executions e set status='skipped',finished_at=p_now,error='Scheduled campaign stopped after the scheduler was unavailable'
    from workflow_scheduled_jobs j join workflow_scheduled_runs r on r.id=j.run_id
    where e.id=j.execution_id and e.status='queued' and r.status='expired';
  get diagnostics expired_jobs = row_count;
  update workflow_executions e set status='failed',finished_at=p_now,
    error='A running email did not finish. Check delivery history before retrying; provider acceptance may be uncertain'
    from workflow_scheduled_jobs j join workflow_scheduled_runs r on r.id=j.run_id
    where e.id=j.execution_id and e.status='running'
      and (r.status='expired' or e.claimed_at<p_now-interval '15 minutes');
  get diagnostics uncertain_jobs = row_count;
  update workflow_scheduled_runs r set status='completed' where r.status='active'
    and not exists(select 1 from workflow_scheduled_jobs j join workflow_executions e on e.id=j.execution_id
      where j.run_id=r.id and e.status in ('queued','running'));
  update workflow_scheduled_runs set last_seen=p_now where status='active';

  for candidate_day in select local_day union all select local_day-1 loop
  for rule in select * from workflow_rules where active and action_type='send_scheduled_email'
    and ((trigger_type='schedule.once' and definition#>>'{schedule,date}'=candidate_day::text)
      or (trigger_type='schedule.annual' and definition#>>'{schedule,date}'=to_char(candidate_day,'MM-DD'))
      or trigger_type='schedule.birthday')
    order by created_at,id loop
    v_scheduled_at:=(candidate_day+(rule.definition#>>'{schedule,time}')::time) at time zone 'America/Phoenix';
    if v_scheduled_at>p_now or v_scheduled_at<=p_now-interval '10 minutes' or v_scheduled_at<rule.active_since
      or not exists(select 1 from workflow_rule_versions v where v.rule_id=rule.id and v.revision=rule.revision and v.recorded_at<=v_scheduled_at)
      then continue; end if;
    v_run_id:=null;
    insert into workflow_scheduled_runs(rule_id,rule_revision,scheduled_at,last_seen)
      values(rule.id,rule.revision,v_scheduled_at,p_now) on conflict(rule_id,scheduled_at) do nothing returning id into v_run_id;
    if v_run_id is null then continue; end if;
    with candidates as (
      select 'clients'::text as source_table,c.id as source_id,lower(btrim(c.email)) as email,0 as priority,c.created_at
        from clients c where nullif(btrim(c.email),'') is not null
      union all
      select 'leads',l.id,lower(btrim(l.email)),1,l.created_at from leads l
        where l.archived_at is null and nullif(btrim(l.email),'') is not null
          and (l.account_id is null or not exists(select 1 from clients c where c.id=l.account_id and nullif(btrim(c.email),'') is not null))
    ), eligible as (
      select c.*,workflow_source_context(c.source_table,c.source_id) as source_context from candidates c
      where c.email ~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'
        and (rule.trigger_type<>'schedule.birthday' or (
          workflow_contact_birthday(c.source_table,c.source_id)<=candidate_day
          and to_char(workflow_contact_birthday(c.source_table,c.source_id),'MM-DD')=to_char(candidate_day,'MM-DD')))
    ), deduplicated as (
      select distinct on (email) * from eligible
        where source_context is not null and workflow_matches(rule.definition,source_context)
        order by email,priority,created_at,source_id
    ), inserted_events as (
      insert into workflow_events(event_key,event_type,source_table,source_id,occurred_at,context)
      select 'scheduled:'||v_run_id||':'||source_table||':'||source_id,rule.trigger_type,source_table,source_id,v_scheduled_at,source_context
        from deduplicated
      returning id
    ), inserted_jobs as (
      insert into workflow_executions(event_id,rule_id,rule_revision,definition,owner_id,status)
      select id,rule.id,rule.revision,rule.definition,rule.owner_id,'queued' from inserted_events returning id
    )
    insert into workflow_scheduled_jobs(execution_id,run_id) select id,v_run_id from inserted_jobs;
    total:=total+1;
  end loop;
  end loop;
  return jsonb_build_object('started',total,'expired_jobs',expired_jobs,'uncertain_jobs',uncertain_jobs);
end;
$$;
revoke all on function public.emit_scheduled_email_events_at(timestamptz) from public,anon,authenticated,service_role;
create function public.emit_scheduled_email_events()
returns jsonb language sql security definer set search_path=public as $$ select emit_scheduled_email_events_at(clock_timestamp()) $$;
revoke all on function public.emit_scheduled_email_events() from public,anon,authenticated,service_role;
grant execute on function public.emit_scheduled_email_events() to service_role;

create function public.scheduled_email_recipient(job workflow_executions)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare event workflow_events; context jsonb; recipient text; run workflow_scheduled_runs;
begin
  select * into event from workflow_events where id=job.event_id;
  select r.* into run from workflow_scheduled_jobs j join workflow_scheduled_runs r on r.id=j.run_id where j.execution_id=job.id;
  context:=workflow_execution_context(job);
  recipient:=lower(btrim(coalesce(context->>'email','')));
  if run.id is null or run.status<>'active' or run.last_seen<clock_timestamp()-interval '15 minutes'
    or context is null or event.source_table not in ('clients','leads') or event.event_type not in ('schedule.once','schedule.annual','schedule.birthday')
    or (event.event_type='schedule.birthday' and (workflow_contact_birthday(event.source_table,event.source_id) is null
      or to_char(workflow_contact_birthday(event.source_table,event.source_id),'MM-DD')<>to_char(run.scheduled_at at time zone 'America/Phoenix','MM-DD')))
    or not exists(select 1 from workflow_rules r where r.id=job.rule_id and r.active and r.revision=job.rule_revision)
    or recipient !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'
    or recipient is distinct from lower(btrim(coalesce(event.context->>'email','')))
    or exists(select 1 from outreach_opt_outs where lower(email)=recipient)
    or exists(select 1 from email_suppressions where lower(email)=recipient)
    then return null; end if;
  return jsonb_build_object('target_type',case event.source_table when 'clients' then 'client' else 'lead' end,
    'target_id',event.source_id,'email',recipient);
end;
$$;
revoke all on function public.scheduled_email_recipient(public.workflow_executions) from public,anon,authenticated,service_role;

create function public.claim_scheduled_email_workflow()
returns jsonb language plpgsql security definer set search_path=public as $$
declare job workflow_executions; recipient jsonb;
begin
  select e.* into job from workflow_executions e join workflow_scheduled_jobs j on j.execution_id=e.id
    where e.status='queued' order by e.id for update of e skip locked limit 1;
  if job.id is null then return null; end if;
  recipient:=scheduled_email_recipient(job);
  if recipient is null then
    update workflow_executions set status='skipped',finished_at=clock_timestamp(),
      error='Scheduled recipient, audience, rule or marketing permission is no longer eligible' where id=job.id;
    return jsonb_build_object('id',job.id,'skipped',true);
  end if;
  update workflow_executions set status='running',claimed_at=clock_timestamp() where id=job.id;
  return jsonb_build_object('id',job.id,'definition',job.definition)||recipient;
end;
$$;
revoke all on function public.claim_scheduled_email_workflow() from public,anon,authenticated,service_role;
grant execute on function public.claim_scheduled_email_workflow() to service_role;

create function public.check_scheduled_email_workflow(p_job uuid,p_email text)
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select (scheduled_email_recipient(e)->>'email')=p_email from workflow_executions e
    where e.id=p_job and e.status='running' and e.definition#>>'{action,type}'='send_scheduled_email'),false);
$$;
revoke all on function public.check_scheduled_email_workflow(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.check_scheduled_email_workflow(uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
