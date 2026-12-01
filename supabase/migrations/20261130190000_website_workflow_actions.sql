begin;

create table public.lead_tags (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  tag text not null check(length(btrim(tag)) between 1 and 100),
  created_at timestamptz not null default now(),
  unique (lead_id, tag)
);
alter table public.lead_tags enable row level security;
revoke all on public.lead_tags from public, anon, authenticated;
grant all on public.lead_tags to service_role;

create or replace function public.workspace_has_website_submission(p_source text, p_payload jsonb)
returns boolean language sql immutable as $$
  select case when p_payload#>>'{_intake,channel}'='manual' then false
    else public.workspace_is_website(p_source) or public.workspace_is_website(p_payload->>'source')
      or coalesce(p_payload#>>'{_intake,channel}'='website',false) end;
$$;

alter function public.validate_workflow_definition(jsonb) rename to validate_workflow_definition_v1;
create function public.validate_workflow_definition(p_definition jsonb)
returns void language plpgsql set search_path=public as $$
declare action jsonb:=p_definition->'action'; kind text:=action->>'type'; member_id text;
begin
  if kind is null or kind not in ('assign_lead','update_lead_stage','add_tag','send_website_email') then
    perform validate_workflow_definition_v1(p_definition); return;
  end if;
  if jsonb_typeof(action) is distinct from 'object'
    or (select array_agg(k order by k) from jsonb_object_keys(action) as keys(k))
      is distinct from array['assignee','content','delay_minutes','priority','type']::text[]
    or jsonb_typeof(action->'content') is distinct from 'string'
    or action->'delay_minutes' is distinct from '0'::jsonb
    or action->>'priority' is distinct from 'medium'
    or jsonb_typeof(action->'assignee') not in ('null','string') then
    raise exception 'Invalid workflow action fields' using errcode='22023';
  end if;
  member_id:=action->>'assignee';
  if kind='assign_lead' then
    if action->>'content'<>'' or member_id is null
      or member_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or not exists(select 1 from agency_members where user_id::text=member_id and active) then
      raise exception 'Choose an active member for lead assignment' using errcode='22023';
    end if;
  elsif member_id is not null then
    raise exception 'Assignment applies only to lead assignment and task actions' using errcode='22023';
  end if;
  if kind in ('assign_lead','update_lead_stage') and p_definition->>'event' not in ('lead.created','lead.stage_changed','website.submitted') then
    raise exception 'Lead actions require a lead or website event' using errcode='22023';
  end if;
  if kind='update_lead_stage' and action->>'content' not in ('new','contacted','quoted') then
    raise exception 'Choose an active lead stage' using errcode='22023';
  end if;
  if kind='add_tag' and (length(btrim(action->>'content')) not between 1 and 100 or action->>'content' is distinct from btrim(action->>'content')) then
    raise exception 'Enter a tag of 1-100 characters' using errcode='22023';
  end if;
  if kind='send_website_email' and (p_definition->>'event'<>'website.submitted'
    or action->>'content' !~ '^[a-z][a-z0-9_]{0,79}:[1-9][0-9]{0,8}$') then
    raise exception 'Choose a saved template revision for a website submission' using errcode='22023';
  end if;
  perform validate_workflow_definition_v1(jsonb_set(p_definition,'{action}',
    '{"type":"notify","content":"validated","delay_minutes":0,"priority":"medium","assignee":null}'::jsonb));
end;
$$;
revoke all on function public.validate_workflow_definition(jsonb) from public,anon,authenticated,service_role;

create or replace function public.workflow_execution_context(p_job workflow_executions)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare event workflow_events; context jsonb;
begin
  select * into event from workflow_events where id=p_job.event_id;
  context:=workflow_source_context(event.source_table,event.source_id);
  if context is null or context->'target_type' is distinct from event.context->'target_type'
    or context->'target_id' is distinct from event.context->'target_id'
    or not workflow_matches(p_job.definition,case when event.event_type='website.submitted' then event.context else context end)
    or not exists(select 1 from workflow_rules where id=p_job.rule_id and active)
    or not exists(select 1 from agency_members where user_id=p_job.owner_id and active and role='owner') then return null; end if;
  if event.event_type in ('lead.created','lead.stage_changed') and not exists(
    select 1 from leads l where l.id=event.source_id and l.archived_at is null
      and lower(coalesce(l.status,'')) not in ('won','lost','archived','deleted')
  ) then return null; end if;
  if event.event_type='website.submitted' and not exists(
    select 1 from lead_intake_events i where i.id=event.source_id and i.dismissed_at is null
      and (i.handled_at is null or exists(select 1 from workflow_executions sibling
        where sibling.event_id=event.id and sibling.status='succeeded'
          and sibling.definition#>>'{action,type}'='update_lead_stage'))
  ) then return null; end if;
  if p_job.definition#>>'{action,type}'='create_task' and workflow_builtin_owns(event,context) then return null; end if;
  if p_job.definition#>>'{action,type}'='create_note' and context->>'lead_id' is null and context->>'client_id' is null then return null; end if;
  if event.event_type='reminder.due' and (context->'reminder_version' is distinct from event.context->'reminder_version'
    or (context->>'due_date')::timestamptz>clock_timestamp() or context->>'status'<>'open') then return null; end if;
  if event.event_type='renewal.milestone' and context->'renewal_date' is distinct from event.context->'renewal_date' then return null; end if;
  return context;
end;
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
      case when ranked.position>1 and definition#>>'{action,type}' in ('create_task','enroll_sequence','draft_sequence','send_website_email') then 'skipped' else 'queued' end,
      case when ranked.position>1 and definition#>>'{action,type}' in ('create_task','enroll_sequence','draft_sequence','send_website_email') then clock_timestamp() end,
      case when ranked.position>1 and definition#>>'{action,type}'='send_website_email'
        then 'The earliest matching rule owns this website email'
        when ranked.position>1 and definition#>>'{action,type}' in ('create_task','enroll_sequence','draft_sequence')
        then 'The earliest matching rule owns this task or sequence action' end
    from (select r.*,row_number() over(partition by case when action_type in ('enroll_sequence','draft_sequence') then 'sequence' else action_type end
      order by created_at,id) as position from workflow_rules r
      where active and trigger_type=p_type and p_occurred>=active_since and workflow_matches(definition,context)) ranked;
  return event_id;
end;
$$;

create function public.execute_workflow_record_actions(p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path=public as $$
declare job workflow_executions; context jsonb; action jsonb; changed integer; account_changed integer; succeeded integer:=0; skipped integer:=0; failed integer:=0;
begin
  if p_limit not between 1 and 100 then raise exception 'Choose a workflow batch of 1-100' using errcode='22023'; end if;
  for job in select * from workflow_executions where status='queued' and not backlog_pending
    and definition#>>'{action,type}' in ('assign_lead','update_lead_stage','add_tag')
    order by id for update skip locked limit p_limit loop
    begin
      context:=workflow_execution_context(job);
      if context is null then
        update workflow_executions set status='skipped',finished_at=clock_timestamp(),error='Rule paused, target changed or eligibility no longer matches' where id=job.id;
        skipped:=skipped+1; continue;
      end if;
      action:=job.definition->'action'; changed:=0;
      if action->>'type'='assign_lead' then
        if not exists(select 1 from agency_members where user_id::text=action->>'assignee' and active) then
          raise exception 'The selected member is no longer active';
        end if;
        update leads set agent_user_id=(action->>'assignee')::uuid where id=(context->>'lead_id')::uuid
          and agent_user_id is null and archived_at is null;
        get diagnostics changed=row_count;
      elsif action->>'type'='update_lead_stage' then
        update leads set status=action->>'content',pipeline_stage=action->>'content',stage_changed_at=clock_timestamp(),last_activity_at=clock_timestamp(),lost_reason=null
          where id=(context->>'lead_id')::uuid and archived_at is null
          and status in ('new','contacted','quoted')
          and (status is distinct from action->>'content' or pipeline_stage is distinct from action->>'content');
        get diagnostics changed=row_count;
        if changed>0 then
          insert into notifications(client_id,type,message,href,read)
            values(null,'lead',coalesce(context->>'name','A lead')||' is now in '||initcap(action->>'content'),'/leads?lead='||(context->>'lead_id'),false);
        end if;
      else
        if context->>'lead_id' is not null then
          insert into lead_tags(lead_id,tag) values((context->>'lead_id')::uuid,action->>'content') on conflict do nothing;
          get diagnostics changed=row_count;
        end if;
        if context->>'client_id' is not null then
          insert into client_tags(client_id,tag) values((context->>'client_id')::uuid,action->>'content') on conflict do nothing;
          get diagnostics account_changed=row_count;
          changed:=changed+account_changed;
        end if;
      end if;
      if changed=0 then
        update workflow_executions set status='skipped',finished_at=clock_timestamp(),error='No eligible change: the record may already be assigned, updated or tagged' where id=job.id;
        skipped:=skipped+1;
      else
        update workflow_executions set status='succeeded',claimed_at=clock_timestamp(),finished_at=clock_timestamp(),result=jsonb_build_object('changed',changed) where id=job.id;
        succeeded:=succeeded+1;
      end if;
    exception when others then
      raise log 'Workflow record action % failed: %',job.id,sqlerrm;
      update workflow_executions set status='failed',finished_at=clock_timestamp(),error=sqlerrm where id=job.id;
      failed:=failed+1;
    end;
  end loop;
  return jsonb_build_object('succeeded',succeeded,'skipped',skipped,'failed',failed);
end;
$$;

create function public.claim_website_email_workflow()
returns jsonb language plpgsql security definer set search_path=public as $$
declare job workflow_executions; event workflow_events; intake lead_intake_events; lead leads; context jsonb; recipient text;
begin
  select * into job from workflow_executions where status='queued' and not backlog_pending
    and definition#>>'{action,type}'='send_website_email' order by id for update skip locked limit 1;
  if job.id is null then return null; end if;
  select * into event from workflow_events where id=job.event_id;
  context:=workflow_execution_context(job);
  select * into intake from lead_intake_events where id=event.source_id;
  select * into lead from leads where id=intake.lead_id;
  recipient:=lower(btrim(coalesce(intake.snapshot->>'email','')));
  if context is null or event.event_type<>'website.submitted' or event.event_key like 'backlog:%'
    or lead.id is null or lead.archived_at is not null or lower(coalesce(lead.status,'')) in ('won','lost','archived','deleted')
    or recipient !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'
    or recipient is distinct from lower(btrim(coalesce(lead.email,'')))
    or intake.snapshot#>>'{metadata,contactConsent,accepted}'='false'
    or lead.form_payload#>>'{metadata,contactConsent,accepted}'='false'
    or exists(select 1 from record_contact_preferences p where p.do_not_contact and
      (p.lead_id=lead.id or (lead.account_id is not null and
        (p.client_id=lead.account_id or p.lead_id in (select id from leads where account_id=lead.account_id)))))
    or exists(select 1 from outreach_opt_outs where lower(email)=recipient)
    or exists(select 1 from email_suppressions where email=recipient)
    or exists(select 1 from marketing_email_consents where email=recipient and revoked_at is not null) then
    update workflow_executions set status='skipped',finished_at=clock_timestamp(),
      error='Submission or recipient is no longer eligible, or email permission was revoked' where id=job.id;
    return jsonb_build_object('id',job.id,'skipped',true);
  end if;
  insert into marketing_email_consents(email,source,consented_at)
    values(recipient,'Website submission '||intake.id::text,intake.received_at)
    on conflict(email) do nothing;
  if not exists(select 1 from marketing_email_consents where email=recipient and revoked_at is null) then
    update workflow_executions set status='skipped',finished_at=clock_timestamp(),error='Email permission was revoked' where id=job.id;
    return jsonb_build_object('id',job.id,'skipped',true);
  end if;
  update workflow_executions set status='running',claimed_at=clock_timestamp() where id=job.id;
  return jsonb_build_object('id',job.id,'rule_id',job.rule_id,'owner_id',job.owner_id,'definition',job.definition,
    'lead_id',lead.id,'email',recipient,'intake_id',intake.id);
end;
$$;
revoke all on function public.execute_workflow_record_actions(integer),public.claim_website_email_workflow()
  from public,anon,authenticated,service_role;
grant execute on function public.execute_workflow_record_actions(integer),public.claim_website_email_workflow() to service_role;

alter function public.preview_automation_job(text) rename to preview_automation_job_before_website;
create function public.preview_automation_job(p_job text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare preview jsonb; extra bigint;
begin
  preview:=preview_automation_job_before_website(p_job);
  if p_job='custom-workflows' then
    select least(50,count(*)) into extra from workflow_executions
      where status='queued' and definition#>>'{action,type}' in ('assign_lead','update_lead_stage','add_tag');
    extra:=extra+(select least(1,count(*)) from workflow_executions
      where status='queued' and definition#>>'{action,type}'='send_website_email');
    preview:=jsonb_set(jsonb_set(preview,'{records}',to_jsonb((preview->>'records')::bigint+extra)),'{may_send_email}','true'::jsonb);
  end if;
  return preview;
end;
$$;
revoke all on function public.preview_automation_job_before_website(text),public.preview_automation_job(text) from public,anon,authenticated,service_role;
grant execute on function public.preview_automation_job(text) to service_role;

alter function public.workflow_backlog_candidates(uuid) rename to workflow_backlog_candidates_before_website;
create function public.workflow_backlog_candidates(p_rule uuid)
returns table(event_type text,source_table text,source_id uuid,context jsonb)
language sql stable security definer set search_path=public as $$
  select candidate.* from workflow_backlog_candidates_before_website(p_rule) candidate
  where exists(select 1 from workflow_rules where id=p_rule and definition#>>'{action,type}'<>'send_website_email');
$$;
revoke all on function public.workflow_backlog_candidates_before_website(uuid),public.workflow_backlog_candidates(uuid)
  from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
