do $test$
declare owner_id uuid:=gen_random_uuid(); v_lead_id uuid:=gen_random_uuid(); first_rule uuid:=gen_random_uuid();
  second_rule uuid:=gen_random_uuid(); v_event_id uuid; result jsonb; definition jsonb; action jsonb;
  v_email text:='synthetic@example.invalid'; blocked boolean;
begin
  insert into agency_members(user_id,active,role) values(owner_id,true,'owner');
  insert into leads(id,full_name,email,status) values(v_lead_id,'Synthetic lead',v_email,'new');
  action:=jsonb_build_object('type','send_lead_email','content','introduction:latest','delay_minutes',0,'priority','medium','assignee',null);
  definition:=jsonb_build_object('schema_version',1,'name','Synthetic rule','event','lead.created','active',true,
    'conditions',jsonb_build_object('sources','[]'::jsonb,'stages','[]'::jsonb,'statuses','[]'::jsonb,'lines','[]'::jsonb,'assignee',null,'tags',jsonb_build_array('vip')),
    'action',action);
  perform validate_workflow_definition(definition);
  blocked:=false;
  begin perform validate_workflow_definition(jsonb_set(definition,'{event}','"policy.changed"'::jsonb));
  exception when invalid_parameter_value then blocked:=true; end;
  if not blocked then raise exception 'Unsupported email event was accepted'; end if;
  blocked:=false;
  begin perform validate_workflow_definition(jsonb_set(definition,'{conditions,tags}','["VIP"]'::jsonb));
  exception when invalid_parameter_value then blocked:=true; end;
  if not blocked then raise exception 'Unnormalized audience tag was accepted'; end if;

  insert into workflow_rules(id,trigger_type,action_type,active,active_since,created_at,revision,definition,owner_id)
    values(first_rule,'lead.created','send_lead_email',true,now()-interval '1 minute',now()-interval '2 minutes',1,definition,owner_id),
      (second_rule,'lead.created','send_lead_email',true,now()-interval '1 minute',now()-interval '1 minute',1,
       jsonb_set(definition,'{conditions,tags}','["auto"]'::jsonb),owner_id);
  v_event_id:=queue_workflow_event('lead.created','leads',v_lead_id,'test:first',clock_timestamp());
  if (select count(*) from workflow_executions where event_id=v_event_id and status='queued')<>2 then
    raise exception 'Lead event did not queue both audience candidates';
  end if;
  insert into lead_tags(lead_id,tag) values(v_lead_id,'Auto');
  insert into marketing_email_consents(email,revoked_at) values(v_email,null);
  result:=claim_lead_email_workflow();
  if result->>'skipped'<>'true' then raise exception 'Nonmatching first audience was not skipped: %',result; end if;
  result:=claim_lead_email_workflow();
  if result->>'lead_id'<>v_lead_id::text or result->>'email'<>v_email then raise exception 'Matching consented lead was not claimed: %',result; end if;
  if not check_lead_email_workflow((result->>'id')::uuid,v_email) then raise exception 'Eligible running job failed its final check'; end if;
  delete from lead_tags where lead_tags.lead_id=v_lead_id;
  if check_lead_email_workflow((result->>'id')::uuid,v_email) then raise exception 'Removed audience tag passed the final check'; end if;
  insert into lead_tags(lead_id,tag) values(v_lead_id,'Auto');
  if claim_lead_email_workflow() is not null then raise exception 'An email job was claimed twice'; end if;
  if queue_workflow_event('lead.created','leads',v_lead_id,'test:first',clock_timestamp()) is not null then
    raise exception 'Event replay created duplicate work';
  end if;

  insert into lead_tags(lead_id,tag) values(v_lead_id,'VIP');
  v_event_id:=queue_workflow_event('lead.created','leads',v_lead_id,'test:competing',clock_timestamp());
  result:=claim_lead_email_workflow();
  if result->>'lead_id'<>v_lead_id::text then raise exception 'First competing rule was not claimed'; end if;
  result:=claim_lead_email_workflow();
  if result->>'skipped'<>'true' then raise exception 'Competing rule could send the same event twice'; end if;
  delete from lead_tags where lead_tags.lead_id=v_lead_id and tag='VIP';

  v_event_id:=queue_workflow_event('lead.created','leads',v_lead_id,'test:no-consent',clock_timestamp());
  update marketing_email_consents set revoked_at=now() where marketing_email_consents.email=v_email;
  result:=claim_lead_email_workflow();
  result:=claim_lead_email_workflow();
  if result->>'skipped'<>'true' then raise exception 'Revoked consent was accepted'; end if;
  if not exists(select 1 from workflow_executions e where e.event_id=v_event_id and e.status='running') then
    raise exception 'Separate marketing permission still blocked the workflow';
  end if;

  delete from marketing_email_consents where marketing_email_consents.email=v_email;
  v_event_id:=queue_workflow_event('lead.created','leads',v_lead_id,'test:no-permission',clock_timestamp());
  perform claim_lead_email_workflow();
  perform claim_lead_email_workflow();
  if not exists(select 1 from workflow_executions e where e.event_id=v_event_id and e.status='running')
    or exists(select 1 from marketing_email_consents c where c.email=v_email) then
    raise exception 'Missing marketing permission blocked the workflow or was fabricated';
  end if;
  insert into marketing_email_consents(email,revoked_at) values(v_email,null);
  insert into outreach_opt_outs(email) values(v_email);
  v_event_id:=queue_workflow_event('lead.created','leads',v_lead_id,'test:opt-out',clock_timestamp());
  perform claim_lead_email_workflow();
  perform claim_lead_email_workflow();
  if exists(select 1 from workflow_executions e where e.event_id=v_event_id and e.status='running') then
    raise exception 'An opted-out lead was claimed';
  end if;
  delete from outreach_opt_outs where outreach_opt_outs.email=v_email;
  v_event_id:=queue_workflow_event('lead.created','leads',v_lead_id,'test:changed-rule',clock_timestamp());
  update workflow_rules set revision=2 where id in (first_rule,second_rule);
  perform claim_lead_email_workflow();
  perform claim_lead_email_workflow();
  if exists(select 1 from workflow_executions e where e.event_id=v_event_id and e.status='running') then
    raise exception 'An outdated rule was allowed to send';
  end if;
  if has_function_privilege('authenticated','public.claim_lead_email_workflow()','execute') then
    raise exception 'Browser role can bypass claim controls';
  end if;
end;
$test$;
