begin;

do $migration$
declare definition text:=pg_get_functiondef('public.workflow_execution_context(public.workflow_executions)'::regprocedure);
  old_check text:='not exists(select 1 from agency_members where user_id=p_job.owner_id and active and role=''owner'')';
begin
  if strpos(definition,old_check)=0 then raise exception 'Workflow actor authorization changed; review before migration'; end if;
  execute replace(definition,old_check,'not public.team_has_permission(p_job.owner_id,''automation.manage'',''agency'')');
end;
$migration$;

create or replace function public.claim_website_email_workflow()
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
    or exists(select 1 from outreach_opt_outs where lower(btrim(email))=recipient)
    or exists(select 1 from email_suppressions where lower(btrim(email))=recipient) then
    update workflow_executions set status='skipped',finished_at=clock_timestamp(),
      error='Submission or recipient is no longer eligible, unsubscribed or suppressed' where id=job.id;
    return jsonb_build_object('id',job.id,'skipped',true);
  end if;
  update workflow_executions set status='running',claimed_at=clock_timestamp() where id=job.id;
  return jsonb_build_object('id',job.id,'rule_id',job.rule_id,'owner_id',job.owner_id,'definition',job.definition,
    'lead_id',lead.id,'email',recipient,'intake_id',intake.id);
end;
$$;
notify pgrst,'reload schema';
commit;
