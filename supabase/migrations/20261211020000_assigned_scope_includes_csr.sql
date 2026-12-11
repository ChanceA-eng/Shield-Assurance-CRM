begin;

-- "Assigned" access now covers both assignment slots: the producer (agent_user_id)
-- and the CSR (csr_user_id). The existing permission functions are rewritten in
-- place so their other logic is untouched; a function that no longer contains the
-- expected producer-only check aborts the migration instead of being skipped.
do $$
declare
  qualified text[] := array[
    'submit_staff_policy_request','team_assigned_workspace_tasks','team_assigned_premium_summary',
    'team_assigned_dashboard_renewals','team_assigned_dashboard_claims','team_calendar_allowed',
    'team_conversation_allowed','team_account_document_allowed','team_record_dispatch_allowed',
    'get_business_research','get_record_business_research','get_intelligence_dossier',
    'get_opportunity_dashboard','opportunity_queue'
  ];
  fn text; target record; original text; updated text;
begin
  foreach fn in array qualified || array['save_calendar_event'] loop
    for target in select p.oid from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=fn loop
      original := pg_get_functiondef(target.oid);
      if fn='save_calendar_event' then
        updated := regexp_replace(original,'\yagent_user_id=p_user','(agent_user_id=p_user or csr_user_id=p_user)','g');
      else
        updated := regexp_replace(original,'\y(l|c|a|lead|client)\.agent_user_id\s*=\s*p_actor','(\1.agent_user_id=p_actor or \1.csr_user_id=p_actor)','g');
      end if;
      if updated = original then raise exception 'Function % has no producer-only assignment check to extend.', fn; end if;
      if updated ~ '\yagent_user_id\s*=\s*p_(actor|user)' and updated !~ 'csr_user_id' then
        raise exception 'Function % was not fully updated.', fn;
      end if;
      execute updated;
    end loop;
    if not found then raise exception 'Function % was not found.', fn; end if;
  end loop;
end;
$$;

notify pgrst,'reload schema';
commit;
