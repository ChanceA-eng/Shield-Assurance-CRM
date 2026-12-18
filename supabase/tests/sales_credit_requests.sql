begin;
do $test$
declare
  admin_id uuid := gen_random_uuid();
  agent_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  test_policy uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  second_id uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (admin_id,'credit-admin-'||admin_id||'@example.invalid',now()),
    (agent_id,'credit-agent-'||agent_id||'@example.invalid',now()),
    (other_id,'credit-other-'||other_id||'@example.invalid',now());
  insert into public.agency_members(user_id,email,role)
    select id,email,case when id=admin_id then 'owner' else 'agent' end from auth.users where id in (admin_id,agent_id,other_id);
  insert into public.policies(id,insured_name,carrier,line_of_business,premium,effective_date,renewal_date,status)
    values(test_policy,'Example insured','Carrier','Auto',125,'2026-01-01','2027-01-01','issued');
  perform public.submit_sales_credit_request(agent_id,request_id,'Example insured','ABC','Carrier','2026-01-02',125);
  perform public.submit_sales_credit_request(agent_id,request_id,'Example insured','ABC','Carrier','2026-01-02',125);
  if (select count(*) from public.sales_credit_requests where id=request_id) <> 1 then raise exception 'Retry duplicated request'; end if;
  begin
    perform public.submit_sales_credit_request(other_id,request_id,'Example insured','ABC','Carrier','2026-01-02',125);
    raise exception 'Request ID was reused by another agent';
  exception when serialization_failure then null; end;
  begin
    perform public.review_sales_credit_request(agent_id,request_id,'approved',test_policy,agent_id,0,null);
    raise exception 'Agent approved a sale';
  exception when insufficient_privilege then null; end;
  if exists(select 1 from public.policy_sales_credits where policy_sales_credits.policy_id=test_policy) then
    raise exception 'Pending submission changed the leaderboard';
  end if;
  perform public.review_sales_credit_request(admin_id,request_id,'approved',test_policy,agent_id,0,null);
  if not exists(select 1 from public.policy_sales_credits where policy_sales_credits.policy_id=test_policy
    and seller_user_id=agent_id and written_premium=125) then raise exception 'Approval did not credit the selling agent'; end if;
  begin
    perform public.review_sales_credit_request(admin_id,request_id,'approved',test_policy,other_id,1,null);
    raise exception 'A reviewed request was approved twice';
  exception when serialization_failure then null; end;
  perform public.submit_sales_credit_request(other_id,second_id,'Example insured','ABC','Carrier','2026-01-02',150);
  begin
    perform public.review_sales_credit_request(admin_id,second_id,'approved',test_policy,other_id,0,null);
    raise exception 'Stale credit was overwritten';
  exception when serialization_failure then null; end;
  if (select status from public.sales_credit_requests where id=second_id) <> 'pending' then raise exception 'Stale review changed request'; end if;
  perform public.review_sales_credit_request(admin_id,second_id,'declined',null,null,null,'Incorrect amount');
  if (select decline_reason from public.sales_credit_requests where id=second_id) <> 'Incorrect amount' then raise exception 'Decline reason missing'; end if;
  if has_table_privilege('authenticated','public.sales_credit_requests','select')
    or has_function_privilege('authenticated','public.review_sales_credit_request(uuid,uuid,text,uuid,uuid,integer,text)','execute') then
    raise exception 'Requests exposed to authenticated users';
  end if;
end
$test$;
rollback;
