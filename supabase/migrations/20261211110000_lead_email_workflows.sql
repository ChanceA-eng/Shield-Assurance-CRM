begin;

alter function public.validate_workflow_definition(jsonb) rename to validate_workflow_definition_before_lead_email;
create function public.validate_workflow_definition(p_definition jsonb)
returns void language plpgsql set search_path=public as $$
declare clean jsonb:=p_definition; tags jsonb:=p_definition#>'{conditions,tags}'; item jsonb; kind text:=p_definition#>>'{action,type}';
begin
  if tags is not null then
    if kind not in ('send_website_email','send_lead_email') or jsonb_typeof(tags) is distinct from 'array' then
      raise exception 'Audience tags apply only to email actions' using errcode='22023';
    end if;
    if jsonb_array_length(tags)>20 or
      (select count(*)<>count(distinct value#>>'{}') from jsonb_array_elements(tags)) then
      raise exception 'Choose at most 20 distinct audience tags' using errcode='22023';
    end if;
    for item in select value from jsonb_array_elements(tags) loop
      if jsonb_typeof(item) is distinct from 'string' or length(btrim(item#>>'{}')) not between 1 and 100
        or item#>>'{}' is distinct from lower(btrim(item#>>'{}')) then
        raise exception 'Invalid audience tag' using errcode='22023';
      end if;
    end loop;
    clean:=clean#-'{conditions,tags}';
  end if;
  if kind='send_lead_email' then
    if clean->>'event' is null or clean->>'event' not in ('lead.created','lead.stage_changed') then
      raise exception 'Lead email requires a lead event' using errcode='22023';
    end if;
    clean:=jsonb_set(jsonb_set(clean,'{event}','"website.submitted"'::jsonb),'{action,type}','"send_website_email"'::jsonb);
  end if;
  perform validate_workflow_definition_before_lead_email(clean);
end;
$$;
revoke all on function public.validate_workflow_definition_before_lead_email(jsonb),public.validate_workflow_definition(jsonb)
  from public,anon,authenticated,service_role;

create or replace function public.workflow_matches(p_definition jsonb,p_context jsonb)
returns boolean language sql stable set search_path=public as $$
select p_context is not null
  and (jsonb_array_length(p_definition#>'{conditions,sources}')=0 or p_definition#>'{conditions,sources}' @> jsonb_build_array(p_context->>'source'))
  and (jsonb_array_length(p_definition#>'{conditions,stages}')=0 or p_definition#>'{conditions,stages}' @> jsonb_build_array(p_context->>'stage'))
  and (jsonb_array_length(p_definition#>'{conditions,statuses}')=0 or p_definition#>'{conditions,statuses}' @> jsonb_build_array(p_context->>'status'))
  and (jsonb_array_length(p_definition#>'{conditions,lines}')=0 or p_definition#>'{conditions,lines}' @> jsonb_build_array(p_context->>'line'))
  and (p_definition#>>'{conditions,assignee}' is null or p_definition#>>'{conditions,assignee}'=p_context->>'assignee')
  and not exists (
    select 1 from jsonb_array_elements_text(coalesce(p_definition#>'{conditions,tags}','[]'::jsonb)) wanted(tag)
    where not exists(select 1 from lead_tags t where t.lead_id::text=p_context->>'lead_id' and lower(btrim(t.tag))=wanted.tag)
      and not exists(select 1 from client_tags t where t.client_id::text=p_context->>'client_id' and lower(btrim(t.tag))=wanted.tag)
  );
$$;

create or replace function public.queue_workflow_event(p_type text,p_table text,p_id uuid,p_key text,p_occurred timestamptz)
returns uuid language plpgsql security definer set search_path=public as $$
declare context jsonb; event_id uuid;
begin
  if not exists(select 1 from workflow_rules where active and trigger_type=p_type and p_occurred>=active_since) then return null; end if;
  context:=workflow_source_context(p_table,p_id);
  if context is null then return null; end if;
  insert into workflow_events(event_key,event_type,source_table,source_id,occurred_at,context)
    values(p_key,p_type,p_table,p_id,p_occurred,context) on conflict(event_key) do nothing returning id into event_id;
  if event_id is null then return null; end if;
  insert into workflow_executions(event_id,rule_id,rule_revision,definition,owner_id,status,finished_at,error)
    select event_id,id,revision,definition,owner_id,
      case when ranked.position>1 and action_type in ('create_task','enroll_sequence','draft_sequence','send_website_email') then 'skipped' else 'queued' end,
      case when ranked.position>1 and action_type in ('create_task','enroll_sequence','draft_sequence','send_website_email') then clock_timestamp() end,
      case when ranked.position>1 and action_type='send_website_email' then 'The earliest matching rule owns this email'
        when ranked.position>1 and action_type in ('create_task','enroll_sequence','draft_sequence') then 'The earliest matching rule owns this task or sequence action' end
    from (select r.*,row_number() over(partition by case when action_type in ('enroll_sequence','draft_sequence') then 'sequence' else action_type end
      order by created_at,id) as position from workflow_rules r
      where active and trigger_type=p_type and p_occurred>=active_since
        and workflow_matches(case when action_type='send_lead_email' then definition#-'{conditions,tags}' else definition end,context)) ranked;
  return event_id;
end;
$$;

create function public.lead_email_workflow_recipient(job workflow_executions)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare event workflow_events; lead leads; context jsonb; recipient text;
begin
  select * into event from workflow_events where id=job.event_id;
  context:=workflow_execution_context(job);
  select * into lead from leads where id=event.source_id;
  recipient:=lower(btrim(coalesce(lead.email,'')));
  if context is null or event.source_table<>'leads' or event.event_type not in ('lead.created','lead.stage_changed')
    or event.event_key like 'backlog:%' or lead.id is null
    or not exists(select 1 from workflow_rules r where r.id=job.rule_id and r.active and r.revision=job.rule_revision)
    or recipient !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'
    or recipient is distinct from lower(btrim(coalesce(event.context->>'email','')))
    or exists(select 1 from outreach_opt_outs where lower(email)=recipient)
    or exists(select 1 from email_suppressions where email=recipient) then
    return null;
  end if;
  return jsonb_build_object('lead_id',lead.id,'email',recipient);
end;
$$;
revoke all on function public.lead_email_workflow_recipient(public.workflow_executions) from public,anon,authenticated,service_role;

create function public.claim_lead_email_workflow()
returns jsonb language plpgsql security definer set search_path=public as $$
declare job workflow_executions; recipient jsonb;
begin
  select e.* into job from workflow_executions e join workflow_rules r on r.id=e.rule_id
    where e.status='queued' and not e.backlog_pending and e.definition#>>'{action,type}'='send_lead_email'
    order by r.created_at,r.id,e.id for update of e skip locked limit 1;
  if job.id is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('workflow-lead-email:'||job.event_id::text,0));
  recipient:=lead_email_workflow_recipient(job);
  if recipient is null or exists(select 1 from workflow_executions other where other.event_id=job.event_id and other.id<>job.id
      and other.definition#>>'{action,type}'='send_lead_email' and other.status in ('running','succeeded','failed')) then
    update workflow_executions set status='skipped',finished_at=clock_timestamp(),
      error='Lead, audience, rule or marketing permission is no longer eligible' where id=job.id;
    return jsonb_build_object('id',job.id,'skipped',true);
  end if;
  update workflow_executions set status='running',claimed_at=clock_timestamp() where id=job.id;
  return jsonb_build_object('id',job.id,'definition',job.definition)||recipient;
end;
$$;
revoke all on function public.claim_lead_email_workflow() from public,anon,authenticated,service_role;
grant execute on function public.claim_lead_email_workflow() to service_role;

create function public.check_lead_email_workflow(p_job uuid,p_email text)
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((select (lead_email_workflow_recipient(e)->>'email')=p_email from workflow_executions e
    where e.id=p_job and e.status='running' and e.definition#>>'{action,type}'='send_lead_email'),false);
$$;
revoke all on function public.check_lead_email_workflow(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.check_lead_email_workflow(uuid,text) to service_role;

create or replace function public.workflow_backlog_candidates(p_rule uuid)
returns table(event_type text,source_table text,source_id uuid,context jsonb)
language sql stable security definer set search_path=public as $$
  select candidate.* from workflow_backlog_candidates_before_website(p_rule) candidate
  where exists(select 1 from workflow_rules where id=p_rule and definition#>>'{action,type}' not in ('send_website_email','send_lead_email'));
$$;

create or replace function public.preview_automation_job(p_job text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare preview jsonb; extra bigint;
begin
  preview:=preview_automation_job_before_website(p_job);
  if p_job='custom-workflows' then
    select least(50,count(*)) into extra from workflow_executions
      where status='queued' and definition#>>'{action,type}' in ('assign_lead','update_lead_stage','add_tag');
    extra:=extra+(select least(1,count(*)) from workflow_executions
      where status='queued' and definition#>>'{action,type}'='send_website_email');
    extra:=extra+(select least(1,count(*)) from workflow_executions
      where status='queued' and definition#>>'{action,type}'='send_lead_email');
    preview:=jsonb_set(jsonb_set(preview,'{records}',to_jsonb((preview->>'records')::bigint+extra)),'{may_send_email}','true'::jsonb);
  end if;
  return preview;
end;
$$;
notify pgrst,'reload schema';
commit;
