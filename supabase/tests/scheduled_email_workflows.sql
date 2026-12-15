do $test$
#variable_conflict use_variable
declare
  owner_id uuid:=gen_random_uuid(); rule_id uuid:=gen_random_uuid(); client_id uuid:=gen_random_uuid();
  lead_id uuid:=gen_random_uuid(); pending_id uuid:=gen_random_uuid(); duplicate_id uuid:=gen_random_uuid(); no_consent_id uuid:=gen_random_uuid();
  occurrence timestamptz:=date_trunc('minute',clock_timestamp()); definition jsonb; result jsonb;
  job_id uuid; recipient text; blocked boolean; emitted integer; count_jobs integer;
begin
  insert into agency_members(user_id,active,role) values(owner_id,true,'owner');
  insert into clients(id,full_name,email) values(client_id,'Synthetic client',' Client@Example.invalid ');
  insert into leads(id,full_name,email,status) values
    (lead_id,'Synthetic lead','lead@example.invalid','new'),
    (pending_id,'Pending lead','pending@example.invalid','new'),
    (duplicate_id,'Duplicate lead','client@example.invalid','new'),
    (no_consent_id,'No permission','no-consent@example.invalid','new');
  insert into marketing_email_consents values('client@example.invalid',null),('lead@example.invalid',null),('pending@example.invalid',null);
  insert into client_tags values(client_id,'VIP');
  insert into lead_tags values(lead_id,'VIP'),(pending_id,'VIP'),(duplicate_id,'VIP'),(no_consent_id,'VIP');
  definition:=jsonb_build_object('schema_version',1,'name','Synthetic schedule','event','schedule.once','active',true,
    'conditions',jsonb_build_object('sources','[]'::jsonb,'stages','[]'::jsonb,'statuses','[]'::jsonb,'lines','[]'::jsonb,
      'assignee',null,'tags',jsonb_build_array('vip')),
    'action',jsonb_build_object('type','send_scheduled_email','content','introduction:latest','delay_minutes',0,'priority','medium','assignee',null),
    'schedule',jsonb_build_object('date',to_char(occurrence at time zone 'America/Phoenix','YYYY-MM-DD'),
      'time',to_char(occurrence at time zone 'America/Phoenix','HH24:MI')));
  perform validate_workflow_definition(definition);
  blocked:=false;
  begin perform validate_workflow_definition(definition-'event');
  exception when invalid_parameter_value then blocked:=true; end;
  if not blocked then raise exception 'Missing scheduled event accepted'; end if;
  blocked:=false;
  begin perform validate_workflow_definition(jsonb_set(definition,'{schedule,date}','"2027-02-29"'::jsonb));
  exception when invalid_parameter_value then blocked:=true; end;
  if not blocked then raise exception 'Invalid scheduled date accepted'; end if;
  insert into workflow_rules(id,trigger_type,action_type,active,active_since,created_at,revision,definition,owner_id)
    values(rule_id,'schedule.once','send_scheduled_email',true,occurrence-interval '1 minute',occurrence-interval '2 minutes',1,definition,owner_id);
  insert into workflow_rule_versions values(rule_id,1,occurrence-interval '1 minute');
  if (emit_scheduled_email_events_at(occurrence-interval '1 second')->>'started')::integer<>0 then raise exception 'Campaign started early'; end if;
  update workflow_rule_versions set recorded_at=occurrence+interval '1 second' where workflow_rule_versions.rule_id=rule_id;
  if (emit_scheduled_email_events_at(occurrence+interval '2 seconds')->>'started')::integer<>0 then
    raise exception 'Rule revision created after the scheduled time was started';
  end if;
  update workflow_rule_versions set recorded_at=occurrence-interval '1 minute' where workflow_rule_versions.rule_id=rule_id;
  if (emit_scheduled_email_events_at(occurrence+interval '1 second')->>'started')::integer<>1 then raise exception 'Campaign did not start'; end if;
  if (emit_scheduled_email_events_at(occurrence+interval '2 seconds')->>'started')::integer<>0 then raise exception 'Campaign started twice'; end if;
  select count(*) into count_jobs from workflow_scheduled_jobs;
  if count_jobs<>4 then raise exception 'Expected four distinct recipients, got %',count_jobs; end if;
  if not exists(select 1 from workflow_events where event_key like 'scheduled:%' and source_table='clients' and source_id=client_id)
    or exists(select 1 from workflow_events where event_key like 'scheduled:%' and source_id=duplicate_id) then
    raise exception 'Duplicate address did not prefer client';
  end if;

  result:=claim_scheduled_email_workflow();
  job_id:=(result->>'id')::uuid; recipient:=result->>'email';
  if recipient not in ('client@example.invalid','lead@example.invalid','pending@example.invalid','no-consent@example.invalid') or not check_scheduled_email_workflow(job_id,recipient) then
    raise exception 'Eligible scheduled recipient did not pass final check: %',result;
  end if;
  update workflow_rules set revision=2 where id=rule_id;
  if check_scheduled_email_workflow(job_id,recipient) then raise exception 'Changed revision passed final check'; end if;
  update workflow_rules set revision=1 where id=rule_id;
  insert into outreach_opt_outs values(recipient);
  if check_scheduled_email_workflow(job_id,recipient) then raise exception 'Opted-out recipient passed final check'; end if;
  delete from outreach_opt_outs where email=recipient;
  insert into email_suppressions values(recipient);
  if check_scheduled_email_workflow(job_id,recipient) then raise exception 'Suppressed recipient passed final check'; end if;
  delete from email_suppressions where email=recipient;
  delete from client_tags where client_tags.client_id=client_id;
  delete from lead_tags where lead_tags.lead_id in (lead_id,pending_id,duplicate_id,no_consent_id);
  if check_scheduled_email_workflow(job_id,recipient) then raise exception 'Removed audience tag passed final check'; end if;
  insert into client_tags values(client_id,'VIP');
  insert into lead_tags values(lead_id,'VIP'),(pending_id,'VIP'),(duplicate_id,'VIP'),(no_consent_id,'VIP');
  insert into record_contact_preferences(client_id,do_not_contact) values(client_id,true);
  if recipient='client@example.invalid' and not check_scheduled_email_workflow(job_id,recipient) then
    raise exception 'Contact restriction unexpectedly blocked workflow';
  end if;
  delete from record_contact_preferences;
  if not check_scheduled_email_workflow(job_id,recipient) then raise exception 'Eligible recipient did not recover'; end if;
  update workflow_executions set status='succeeded' where id=job_id;
  result:=claim_scheduled_email_workflow();
  if result->>'email'=recipient or result->>'email' not in ('client@example.invalid','lead@example.invalid','pending@example.invalid','no-consent@example.invalid') then
    raise exception 'Second recipient was lost or duplicated: %',result;
  end if;
  if (emit_scheduled_email_events_at(occurrence+interval '16 minutes')->>'expired_jobs')::integer<>2 then
    raise exception 'Expired queued work was not reported';
  end if;
  if check_scheduled_email_workflow((result->>'id')::uuid,result->>'email') then raise exception 'Expired campaign passed final check'; end if;
  if not exists(select 1 from workflow_executions where id=(result->>'id')::uuid and status='failed'
    and error like '%provider acceptance may be uncertain%') then raise exception 'Interrupted delivery was not flagged for review'; end if;
  if claim_scheduled_email_workflow() is not null then raise exception 'Expired or claimed work was claimed again'; end if;

  update workflow_rules set active=false where id=rule_id;
  rule_id:=gen_random_uuid();
  definition:=jsonb_set(jsonb_set(definition,'{event}','"schedule.annual"'::jsonb),'{schedule,date}','"02-29"'::jsonb);
  definition:=jsonb_set(definition,'{schedule,time}','"09:00"'::jsonb);
  perform validate_workflow_definition(definition);
  insert into workflow_rules(id,trigger_type,action_type,active,active_since,created_at,revision,definition,owner_id)
    values(rule_id,'schedule.annual','send_scheduled_email',true,'2027-01-01','2027-01-01',1,definition,owner_id);
  insert into workflow_rule_versions values(rule_id,1,'2027-01-01');
  emitted:=(emit_scheduled_email_events_at('2027-02-28 16:00:00+00')->>'started')::integer;
  if emitted<>0 then raise exception 'Leap-day rule ran in a non-leap year'; end if;
  emitted:=(emit_scheduled_email_events_at('2028-02-29 16:10:00+00')->>'started')::integer;
  if emitted<>0 then raise exception 'Missed ten-minute start window was accepted'; end if;
  emitted:=(emit_scheduled_email_events_at('2028-02-29 16:09:59+00')->>'started')::integer;
  if emitted<>1 then raise exception 'Leap-day start within window was missed'; end if;
  update workflow_rules set active=false where id=rule_id;
  rule_id:=gen_random_uuid();
  definition:=jsonb_set(jsonb_set(definition,'{schedule,date}','"12-31"'::jsonb),'{schedule,time}','"23:59"'::jsonb);
  insert into workflow_rules(id,trigger_type,action_type,active,active_since,created_at,revision,definition,owner_id)
    values(rule_id,'schedule.annual','send_scheduled_email',true,'2027-01-01','2027-01-01',1,definition,owner_id);
  insert into workflow_rule_versions values(rule_id,1,'2027-01-01');
  emitted:=(emit_scheduled_email_events_at('2029-01-01 07:04:00+00')->>'started')::integer;
  if emitted<>1 then raise exception 'Previous-day occurrence within window was missed across midnight'; end if;
  update workflow_rules set active=false;
  update workflow_executions set status='skipped' where status='queued';
  rule_id:=gen_random_uuid();
  definition:=jsonb_set(jsonb_set(definition,'{event}','"schedule.birthday"'::jsonb),'{schedule,date}','""'::jsonb);
  definition:=jsonb_set(definition,'{schedule,time}',to_jsonb(to_char(occurrence at time zone 'America/Phoenix','HH24:MI')));
  perform validate_workflow_definition(definition);
  insert into personal_applicants(account_id,dob) values(client_id,('2000-'||to_char(occurrence at time zone 'America/Phoenix','MM-DD'))::date);
  update leads set form_payload=jsonb_build_object('agent_intake',jsonb_build_object('answers',
    jsonb_build_object('dob','2000-'||to_char(occurrence at time zone 'America/Phoenix','MM-DD')))) where id=lead_id;
  insert into workflow_rules(id,trigger_type,action_type,active,active_since,created_at,revision,definition,owner_id)
    values(rule_id,'schedule.birthday','send_scheduled_email',true,occurrence-interval '1 minute',occurrence-interval '2 minutes',1,definition,owner_id);
  insert into workflow_rule_versions values(rule_id,1,occurrence-interval '1 minute');
  emitted:=(emit_scheduled_email_events_at(occurrence+interval '1 second')->>'started')::integer;
  if emitted<>1 then raise exception 'Birthday campaign did not start'; end if;
  if (select count(*) from workflow_executions where workflow_executions.rule_id=rule_id)<>2 then
    raise exception 'Birthday campaign selected the wrong contacts';
  end if;
  if exists(select 1 from workflow_events e join workflow_executions x on x.event_id=e.id where x.rule_id=rule_id and e.context::text like '%2000-%') then
    raise exception 'Birthday date leaked into workflow event';
  end if;
  result:=claim_scheduled_email_workflow();
  if not check_scheduled_email_workflow((result->>'id')::uuid,result->>'email') then raise exception 'Birthday recipient was not eligible'; end if;
  update personal_applicants set dob='1990-01-01' where account_id=client_id;
  update leads set form_payload='{}' where id=lead_id;
  if check_scheduled_email_workflow((result->>'id')::uuid,result->>'email') then raise exception 'Changed birthday was not rechecked'; end if;
  if has_function_privilege('authenticated','public.claim_scheduled_email_workflow()','execute')
    or has_function_privilege('service_role','public.emit_scheduled_email_events_at(timestamp with time zone)','execute') then
    raise exception 'Untrusted role can bypass scheduled workflow controls';
  end if;
end;
$test$;
