begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  agent_id uuid := gen_random_uuid();
  p_id uuid := gen_random_uuid();
  saved jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'sales-owner-'||owner_id||'@example.invalid',now()),
    (agent_id,'sales-agent-'||agent_id||'@example.invalid',now());
  insert into public.agency_members(user_id,email,role)
    select id,email,case when id=owner_id then 'owner' else 'agent' end from auth.users where id in (owner_id,agent_id);
  insert into public.policies(id,insured_name,carrier,line_of_business,premium,effective_date,renewal_date,status)
    values(p_id,'Sales credit test','Carrier','Auto',125,'2026-01-01','2027-01-01','issued');
  begin
    perform public.save_policy_sales_credit(agent_id,p_id,agent_id,'2026-01-02',125,0);
    raise exception 'Agent was able to change sales credit';
  exception when insufficient_privilege then null; end;
  saved := public.save_policy_sales_credit(owner_id,p_id,agent_id,'2026-01-02',125.25,0);
  if (saved->>'revision')::int <> 1 then raise exception 'Initial revision incorrect'; end if;
  begin
    perform public.save_policy_sales_credit(owner_id,p_id,null,'2026-01-02',125,0);
    raise exception 'Stale credit update was accepted';
  exception when serialization_failure then null; end;
  saved := public.save_policy_sales_credit(owner_id,p_id,null,'2026-01-03',100,1);
  if (saved->>'revision')::int <> 2 or saved->>'seller_user_id' is not null then
    raise exception 'Correction was not saved';
  end if;
  if (select count(*) from public.policy_sales_credit_history where policy_sales_credit_history.policy_id=p_id) <> 2 then
    raise exception 'Sales credit history was not recorded';
  end if;
  if has_table_privilege('authenticated','public.policy_sales_credits','select')
    or has_function_privilege('authenticated','public.save_policy_sales_credit(uuid,uuid,uuid,date,numeric,integer)','execute') then
    raise exception 'Sales credits exposed to authenticated users';
  end if;
  delete from public.policies where id=p_id;
  if exists(select 1 from public.policy_sales_credits where policy_id=p_id)
    or (select count(*) from public.policy_sales_credit_history where policy_id=p_id) <> 2 then
    raise exception 'Policy deletion did not remove the credit and preserve its history';
  end if;
end
$test$;
rollback;
