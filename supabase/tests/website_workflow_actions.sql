begin;

do $$
begin
  if workspace_has_website_submission('website', '{"_intake":{"channel":"manual"}}'::jsonb) then
    raise exception 'Manual CRM entry must not be a website submission';
  end if;
  if not workspace_has_website_submission('custom campaign', '{"_intake":{"channel":"website"}}'::jsonb) then
    raise exception 'Website submissions with a custom source must be recognized';
  end if;
end;
$$;
do $test$
declare owner_id uuid:=gen_random_uuid(); agent_id uuid:=gen_random_uuid(); v_account_id uuid:=gen_random_uuid();
  v_lead_id uuid; intake_id uuid; v_event_id uuid; definition jsonb; action jsonb; result jsonb; claim jsonb;
  v_email text:='workflow-'||owner_id||'@example.invalid'; v_source text:='workflow-'||owner_id;
  kind text; other uuid; blocked_email text;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'workflow-owner-'||owner_id||'@example.invalid',now()),
    (agent_id,'workflow-agent-'||agent_id||'@example.invalid',now());
  insert into agency_members(user_id,email,role) select id,email,case when id=owner_id then 'owner' else 'agent' end
    from auth.users where id in (owner_id,agent_id);
  insert into clients(id,full_name) values(v_account_id,'Synthetic workflow account');
  definition:=jsonb_build_object('schema_version',1,'name','Website workflow','event','website.submitted','active',true,
    'conditions',jsonb_build_object('sources',jsonb_build_array(v_source),'stages',jsonb_build_array('new'),
      'statuses','[]'::jsonb,'lines','[]'::jsonb,'assignee',null));
  perform validate_workflow_definition(definition||jsonb_build_object('action',
    jsonb_build_object('type','send_website_email','content','introduction:latest','delay_minutes',0,'priority','medium','assignee',null)));
  for action in select * from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('type','assign_lead','content','','delay_minutes',0,'priority','medium','assignee',agent_id),
    jsonb_build_object('type','update_lead_stage','content','contacted','delay_minutes',0,'priority','medium','assignee',null),
    jsonb_build_object('type','add_tag','content','Website','delay_minutes',0,'priority','medium','assignee',null),
    jsonb_build_object('type','send_website_email','content','introduction:1','delay_minutes',0,'priority','medium','assignee',null),
    jsonb_build_object('type','send_website_email','content','introduction:1','delay_minutes',0,'priority','medium','assignee',null))) loop
    perform save_workflow_rule(owner_id,null,0,definition||jsonb_build_object('action',action));
  end loop;
  insert into leads(full_name,email,source,status,pipeline_stage,account_id,form_payload)
    values('Synthetic website lead',v_email,v_source,'new','new',v_account_id,
      jsonb_build_object('email',v_email,'id',gen_random_uuid(),'_intake',jsonb_build_object('channel','website')))
    returning id into v_lead_id;
  select i.id into intake_id from lead_intake_events i where i.lead_id=v_lead_id order by i.received_at desc limit 1;
  select e.id into v_event_id from workflow_events e where e.source_table='lead_intake_events' and e.source_id=intake_id;
  if v_event_id is null or (select count(*) from workflow_executions e where e.event_id=v_event_id and e.status='queued')<>4
    or (select count(*) from workflow_executions e where e.event_id=v_event_id and e.status='skipped')<>1 then
    raise exception 'Website event or competing email rule deduplication failed';
  end if;
  result:=execute_workflow_record_actions(100);
  if result->>'failed'<>'0' or not exists(select 1 from leads l where l.id=v_lead_id and l.agent_user_id=agent_id
    and l.status='contacted' and l.pipeline_stage='contacted')
    or not exists(select 1 from lead_tags t where t.lead_id=v_lead_id and t.tag='Website')
    or not exists(select 1 from client_tags t where t.client_id=v_account_id and t.tag='Website') then
    raise exception 'Assignment, stage or tags failed: %',result;
  end if;
  claim:=claim_website_email_workflow();
  if claim->>'lead_id'<>v_lead_id::text or claim->>'email'<>v_email
    or not exists(select 1 from marketing_email_consents c where c.email=v_email and c.revoked_at is null
      and c.source='Website submission '||intake_id::text) then
    raise exception 'Stage change blocked sibling email or submission permission was not recorded: %',claim;
  end if;
  if claim_website_email_workflow() is not null then raise exception 'Duplicate email was claimed'; end if;
  if queue_workflow_event('website.submitted','lead_intake_events',intake_id,'intake:'||intake_id,clock_timestamp()) is not null then
    raise exception 'Website event replay created duplicate work';
  end if;
  foreach kind in array array['unsubscribed','suppressed','revoked','mismatched','assigned'] loop
    blocked_email:='workflow-'||kind||'-'||owner_id||'@example.invalid';
    if kind='unsubscribed' then insert into outreach_opt_outs(email) values(blocked_email); end if;
    if kind='suppressed' then insert into email_suppressions(email,reason) values(blocked_email,'Synthetic bounce'); end if;
    if kind='revoked' then
      insert into marketing_email_consents(email,source,consented_at,revoked_at) values(blocked_email,'Synthetic revocation',now(),now());
    end if;
    insert into leads(full_name,email,source,status,pipeline_stage,agent_user_id,form_payload)
      values('Synthetic blocked lead',blocked_email,v_source,'new','new',case when kind='assigned' then owner_id end,
        jsonb_build_object('email',case when kind='mismatched' then 'other@example.invalid' else blocked_email end,
          'id',gen_random_uuid(),'_intake',jsonb_build_object('channel','website'))) returning id into other;
    perform execute_workflow_record_actions(100);
    claim:=claim_website_email_workflow();
    if kind='assigned' then
      if not exists(select 1 from leads where id=other and agent_user_id=owner_id) then raise exception 'Assignment overwrote an assigned lead'; end if;
      if claim->>'email'<>blocked_email then raise exception 'Eligible assigned lead could not be claimed'; end if;
    else
      if claim->>'skipped'<>'true' then raise exception 'Blocked submission was claimed for sending: %',kind; end if;
      if kind<>'revoked' and exists(select 1 from marketing_email_consents c where c.email=blocked_email) then
        raise exception 'A blocked submission gained permission: %',kind;
      end if;
      if kind='revoked' and not exists(select 1 from marketing_email_consents c where c.email=blocked_email and c.revoked_at is not null) then
        raise exception 'Revoked permission was restored';
      end if;
    end if;
  end loop;
  if has_table_privilege('authenticated','lead_tags','insert')
    or has_function_privilege('authenticated','claim_website_email_workflow()','execute') then
    raise exception 'A browser role can bypass workflow controls';
  end if;
end;
$test$;
rollback;
