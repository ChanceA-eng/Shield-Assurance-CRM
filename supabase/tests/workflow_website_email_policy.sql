do $test$
#variable_conflict use_variable
declare owner_id uuid:=gen_random_uuid(); lead_id uuid:=gen_random_uuid(); intake_id uuid:=gen_random_uuid();
  event_id uuid:=gen_random_uuid(); rule_id uuid:=gen_random_uuid(); job_id uuid:=gen_random_uuid();
  definition jsonb; result jsonb; email text:='website-policy@example.invalid';
begin
  insert into agency_members values(owner_id,true,'agent');
  insert into leads(id,full_name,email,status,form_payload) values(lead_id,'Synthetic website lead',email,'new',
    '{"metadata":{"contactConsent":{"accepted":false}}}'::jsonb);
  insert into lead_intake_events(id,lead_id,snapshot,received_at) values(intake_id,lead_id,
    jsonb_build_object('email',email,'metadata',jsonb_build_object('contactConsent',jsonb_build_object('accepted',false))),now());
  insert into record_contact_preferences(lead_id,do_not_contact) values(lead_id,true);
  definition:=jsonb_build_object('schema_version',1,'name','Website','event','website.submitted','active',true,
    'conditions',jsonb_build_object('sources','[]'::jsonb,'stages','[]'::jsonb,'statuses','[]'::jsonb,'lines','[]'::jsonb,'assignee',null),
    'action',jsonb_build_object('type','send_website_email','content','introduction:latest','delay_minutes',0,'priority','medium','assignee',null));
  insert into workflow_rules(id,trigger_type,action_type,active,active_since,created_at,revision,definition,owner_id)
    values(rule_id,'website.submitted','send_website_email',true,now(),now(),1,definition,owner_id);
  insert into workflow_events(id,event_key,event_type,source_table,source_id,occurred_at,context)
    values(event_id,'test:website-policy','website.submitted','lead_intake_events',intake_id,now(),
      workflow_source_context('lead_intake_events',intake_id));
  insert into workflow_executions(id,event_id,rule_id,rule_revision,definition,owner_id,status)
    values(job_id,event_id,rule_id,1,definition,owner_id,'queued');
  result:=claim_website_email_workflow();
  if result->>'lead_id'<>lead_id::text then raise exception 'Workflow was blocked by contact or permission fields: %',result; end if;
  update workflow_executions set status='queued' where id=job_id;
  insert into outreach_opt_outs values(email);
  result:=claim_website_email_workflow();
  if result->>'skipped'<>'true' then raise exception 'Unsubscribed website recipient was not blocked'; end if;
end;
$test$;
