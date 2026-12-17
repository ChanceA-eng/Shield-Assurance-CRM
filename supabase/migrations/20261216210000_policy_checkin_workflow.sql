begin;

create table public.policy_checkin_settings (
  id integer primary key check (id=1),
  enabled boolean not null default false,
  personal jsonb not null,
  commercial jsonb not null,
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.agency_members(user_id)
);
insert into public.policy_checkin_settings(id,personal,commercial) values (1,
  '[
    {"id":"personal-90","days_before":90,"purpose":"Review household and coverage changes"},
    {"id":"personal-45","days_before":45,"purpose":"Confirm renewal information with the client"},
    {"id":"personal-20","days_before":20,"purpose":"Follow up on missing client information"},
    {"id":"personal-10","days_before":10,"purpose":"Discuss outstanding decisions with the client"}
  ]'::jsonb,
  '[
    {"id":"commercial-midterm","days_before":"midterm","purpose":"Review changes in business operations and exposures"},
    {"id":"commercial-120","days_before":120,"purpose":"Confirm renewal changes with the client"},
    {"id":"commercial-90","days_before":90,"purpose":"Gather updated business exposures"},
    {"id":"commercial-60","days_before":60,"purpose":"Discuss quotes and coverage with the client"},
    {"id":"commercial-30","days_before":30,"purpose":"Discuss outstanding renewal decisions with the client"}
  ]'::jsonb);

create table public.policy_checkin_groups (
  task_id uuid primary key references public.tasks(id) on delete restrict,
  account_id uuid not null references public.clients(id) on delete restrict,
  active boolean not null default true,
  owner_user_id uuid references public.agency_members(user_id),
  owner_label text,
  assignment_manual boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index policy_checkin_one_open_account
  on public.policy_checkin_groups(account_id) where active;

create table public.policy_checkin_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.policy_checkin_groups(task_id),
  policy_id uuid not null references public.policies(id) on delete restrict,
  term_start date not null,
  term_end date not null,
  checkpoint_key text not null,
  checkpoint_date date not null,
  purpose text not null,
  due_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'completed', 'superseded')),
  unique(policy_id,term_start,term_end,checkpoint_key),
  check (term_start < term_end and checkpoint_date >= term_start and checkpoint_date < term_end),
  check (length(btrim(checkpoint_key)) between 1 and 80 and length(btrim(purpose)) between 1 and 240)
);
create index policy_checkin_items_task on public.policy_checkin_items(task_id,status);

create table public.policy_checkin_attempts (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.policy_checkin_groups(task_id),
  item_ids uuid[] not null,
  actor_id uuid not null references public.agency_members(user_id),
  outcome text not null check (outcome in ('completed','no_answer')),
  notes text not null check (length(btrim(notes)) between 1 and 2000),
  follow_up_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (cardinality(item_ids) > 0),
  check ((outcome = 'no_answer') = (follow_up_at is not null))
);

alter table public.policy_checkin_groups enable row level security;
alter table public.policy_checkin_items enable row level security;
alter table public.policy_checkin_attempts enable row level security;
alter table public.policy_checkin_settings enable row level security;
revoke all on public.policy_checkin_groups,public.policy_checkin_items,public.policy_checkin_attempts,public.policy_checkin_settings from public,anon,authenticated;
grant all on public.policy_checkin_groups,public.policy_checkin_items,public.policy_checkin_attempts,public.policy_checkin_settings to service_role;

create function public.can_work_policy_checkin(p_actor uuid,p_task uuid,p_permission text)
returns boolean language sql stable security definer set search_path=public as $$
  select p_permission in ('tasks.view','tasks.edit')
    and public.team_has_permission(p_actor,p_permission,'self')
    and public.team_has_permission(p_actor,'accounts.view','assigned')
    and exists (
      select 1 from public.tasks t
      join public.agency_members m on m.user_id=p_actor and m.active
      join public.clients c on c.id=t.account_id
      where t.id=p_task and t.action_category='policy_checkin'
        and lower(t.assignee)=lower(m.email)
        and (c.agent_user_id=p_actor or c.csr_user_id=p_actor
          or public.team_has_permission(p_actor,'accounts.view','agency'))
    );
$$;

create function public.team_self_workspace_tasks(p_actor uuid)
returns setof public.tasks language plpgsql stable security definer set search_path=public as $$
begin
  if not public.team_has_permission(p_actor,'tasks.view','self') then
    raise exception 'Personal task access is required.' using errcode='42501';
  end if;
  return query select t.* from public.tasks t
    where ((t.created_by_user_id=p_actor and t.related_id is null and t.account_id is null)
      or (t.action_category='policy_checkin' and public.can_work_policy_checkin(p_actor,t.id,'tasks.view')))
      and not exists (select 1 from public.leads l
        where t.related_type='lead' and l.id=t.related_id and l.archived_at is not null);
end;
$$;
revoke all on function public.can_work_policy_checkin(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.can_work_policy_checkin(uuid,uuid,text) to service_role;
revoke all on function public.team_self_workspace_tasks(uuid) from public,anon,authenticated;
grant execute on function public.team_self_workspace_tasks(uuid) to service_role;

create function public.coordinate_policy_checkin_renewal(p_policy uuid,p_term date,p_enabled boolean)
returns void language sql security definer set search_path=public as $$
  update public.tasks t set description=case
    when p_enabled then
      replace(replace(t.description,
        'Review coverage, remarket if needed, and confirm renewal with the client.',
        'Review coverage and remarket if needed. Check policy check-in history before client contact.'),
        'Review renewal outcome and follow-up for term '||p_term::text||'.',
        'Review renewal outcome for term '||p_term::text||'. Check policy check-in history before client contact.')
    else
      replace(replace(t.description,
        'Review coverage and remarket if needed. Check policy check-in history before client contact.',
        'Review coverage, remarket if needed, and confirm renewal with the client.'),
        'Review renewal outcome for term '||p_term::text||'. Check policy check-in history before client contact.',
        'Review renewal outcome and follow-up for term '||p_term::text||'.')
    end
  where t.renewal_policy_id=p_policy and t.renewal_term=p_term and t.renewal_canonical and t.status='open'
    and (not p_enabled or exists (select 1 from public.policy_checkin_items i
      where i.policy_id=p_policy and i.term_end=p_term and i.status in ('open','completed')))
    and (case when p_enabled then
      t.description like '%Review coverage, remarket if needed, and confirm renewal with the client.%'
      or t.description like '%Review renewal outcome and follow-up for term '||p_term::text||'.%'
    else
      t.description like '%Review coverage and remarket if needed. Check policy check-in history before client contact.%'
      or t.description like '%Review renewal outcome for term '||p_term::text||'. Check policy check-in history before client contact.%'
    end);
$$;
revoke all on function public.coordinate_policy_checkin_renewal(uuid,date,boolean) from public,anon,authenticated;
grant execute on function public.coordinate_policy_checkin_renewal(uuid,date,boolean) to service_role;

create function public.coordinate_new_renewal_task()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.renewal_canonical and new.renewal_policy_id is not null and new.renewal_term is not null
    and (select enabled from public.policy_checkin_settings where id=1) then
    perform public.coordinate_policy_checkin_renewal(new.renewal_policy_id,new.renewal_term,true);
  end if;
  return null;
end;
$$;
revoke all on function public.coordinate_new_renewal_task() from public,anon,authenticated;
create trigger coordinate_new_renewal_task after insert on public.tasks
  for each row execute function public.coordinate_new_renewal_task();

create function public.save_policy_checkin_settings(
  p_actor uuid,p_revision integer,p_enabled boolean,p_personal jsonb,p_commercial jsonb
) returns integer language plpgsql security definer set search_path=public as $$
declare saved_revision integer;
begin
  if not coalesce(public.team_dispatch_allowed(p_actor,'automation.manage'),false) then
    raise exception 'Automation management permission is required.' using errcode='42501';
  end if;
  if p_revision is null or p_enabled is null or jsonb_typeof(p_personal) is distinct from 'array'
    or jsonb_typeof(p_commercial) is distinct from 'array' then
    raise exception 'Valid check-in settings are required.' using errcode='22023';
  end if;
  update public.policy_checkin_settings set enabled=p_enabled,personal=p_personal,commercial=p_commercial,
    revision=revision+1,updated_at=clock_timestamp(),updated_by=p_actor where id=1 and revision=p_revision
    returning revision into saved_revision;
  if not found then raise exception 'Check-in settings changed. Reload and retry.' using errcode='40001'; end if;
  perform public.coordinate_policy_checkin_renewal(i.policy_id,i.term_end,p_enabled)
    from (select distinct policy_id,term_end from public.policy_checkin_items) i;
  insert into public.agency_audit(actor_id,action,details)
    values(p_actor,'policy_checkin_settings_saved',jsonb_build_object('revision',saved_revision,'enabled',p_enabled));
  return saved_revision;
end;
$$;

create function public.guard_policy_checkin_task() returns trigger
language plpgsql set search_path=public as $$
begin
  if exists (select 1 from public.policy_checkin_groups where task_id=old.id)
    and coalesce(current_setting('crm.policy_checkin_transition',true),'') <> old.id::text then
    if new.status is distinct from old.status then
      raise exception 'Use the policy check-in workflow to change this task status.' using errcode='23514';
    end if;
    if new.due_date is distinct from old.due_date then
      if new.due_date is null or old.status <> 'open' then
        raise exception 'Choose a due date for the open check-in.' using errcode='23514';
      end if;
      update public.policy_checkin_items set due_at=new.due_date where task_id=old.id and status='open';
    end if;
    if new.assignee is distinct from old.assignee then
      update public.policy_checkin_groups set assignment_manual=true where task_id=old.id;
    end if;
  end if;
  return new;
end;
$$;
create trigger policy_checkin_task_guard before update of status,due_date,assignee on public.tasks
  for each row execute function public.guard_policy_checkin_task();

-- Each call locks the account before the policy, making simultaneous runs
-- serialize on the one open account task.
create function public.queue_policy_checkins(
  p_account uuid, p_policy uuid, p_start date, p_end date, p_today date, p_checkpoints jsonb, p_settings_revision integer
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  account public.clients%rowtype;
  policy public.policies%rowtype;
  item jsonb;
  group_task uuid;
  created integer := 0;
  task_created boolean := false;
  owner_name text;
  due timestamptz;
begin
  if p_account is null or p_policy is null or p_start is null or p_end is null or p_today is null or p_settings_revision is null
    or p_start >= p_end or p_checkpoints is null or jsonb_typeof(p_checkpoints) <> 'array'
    or jsonb_array_length(p_checkpoints) not between 1 and 12 then
    raise exception 'Valid policy check-in details are required.' using errcode='22023';
  end if;
  perform 1 from public.policy_checkin_settings where id=1 and enabled and revision=p_settings_revision for share;
  if not found then raise exception 'Check-in settings changed. Retry the run.' using errcode='40001'; end if;
  select * into account from public.clients where id=p_account for update;
  if not found then raise exception 'Account not found.' using errcode='P0002'; end if;
  select * into policy from public.policies where id=p_policy for update;
  if not found or coalesce(policy.client_id,policy.account_id) is distinct from p_account
    or policy.effective_date is distinct from p_start
    or coalesce(policy.renewal_date,policy.expiration_date) is distinct from p_end
    or lower(coalesce(policy.status,'')) not in ('active','issued','bound','in_force','inforce')
    or p_today < p_start or p_today >= p_end then
    raise exception 'The policy term changed. Refresh and retry.' using errcode='40001';
  end if;
  if exists (select 1 from public.renewal_reviews r
    where r.policy_id=p_policy and r.renewal_term=p_end
      and r.status in ('retained','renewed','non_renewed','cancelled')) then
    return jsonb_build_object('task_created',false,'items_created',0);
  end if;
  for item in select value from jsonb_array_elements(p_checkpoints) loop
    if jsonb_typeof(item) <> 'object' or length(btrim(coalesce(item->>'key',''))) not between 1 and 80
      or length(btrim(coalesce(item->>'purpose',''))) not between 1 and 240
      or item->>'date' is null or item->>'due_at' is null
      or (item->>'date')::date < p_start or (item->>'date')::date >= p_end
      or (item->>'date')::date > p_today then
      raise exception 'Invalid policy check-in checkpoint.' using errcode='22023';
    end if;
  end loop;
  if (select count(distinct btrim(value->>'key')) from jsonb_array_elements(p_checkpoints)) <> jsonb_array_length(p_checkpoints) then
    raise exception 'Duplicate policy check-in checkpoint.' using errcode='22023';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(p_checkpoints) x
    where not exists (select 1 from public.policy_checkin_items i
      where i.policy_id=p_policy and i.term_start=p_start and i.term_end=p_end and i.checkpoint_key=x.value->>'key')
  ) then return jsonb_build_object('task_created',false,'items_created',0); end if;

  select task_id into group_task from public.policy_checkin_groups where account_id=p_account and active;
  if group_task is null then
    select email into owner_name from public.agency_members where user_id=account.agent_user_id and active;
    insert into public.tasks(subject,description,status,priority,kind,related_type,related_id,account_id,assignee,action_category)
      values ('Policy check-in for ' || account.full_name, 'Review the due policy checkpoints.', 'open', 'medium',
        'task', 'client', p_account, p_account, owner_name, 'policy_checkin')
      returning id into group_task;
    insert into public.policy_checkin_groups(task_id,account_id,owner_user_id,owner_label)
      values(group_task,p_account,account.agent_user_id,owner_name);
    task_created := true;
  end if;
  for item in select value from jsonb_array_elements(p_checkpoints) loop
    insert into public.policy_checkin_items(task_id,policy_id,term_start,term_end,checkpoint_key,checkpoint_date,purpose,due_at)
      values(group_task,p_policy,p_start,p_end,btrim(item->>'key'),(item->>'date')::date,btrim(item->>'purpose'),(item->>'due_at')::timestamptz)
      on conflict (policy_id,term_start,term_end,checkpoint_key) do nothing;
    if found then created := created + 1; end if;
  end loop;
  perform public.coordinate_policy_checkin_renewal(p_policy,p_end,true);
  select min(due_at) into due from public.policy_checkin_items where task_id=group_task and status='open';
  perform set_config('crm.policy_checkin_transition',group_task::text,true);
  update public.tasks set due_date=due,
    priority=case when due <= now() + interval '10 days' then 'high' else 'medium' end
    where id=group_task;
  perform set_config('crm.policy_checkin_transition','',true);
  return jsonb_build_object('task_created',task_created,'items_created',created,'task_id',group_task);
end;
$$;

create function public.record_policy_checkin(
  p_task uuid, p_actor uuid, p_expected_updated_at timestamptz, p_item_ids uuid[],
  p_outcome text, p_notes text, p_follow_up_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_account_id uuid;
  task public.tasks%rowtype;
  actor_name text;
  due timestamptz;
  remaining integer;
begin
  if p_task is null or p_actor is null or p_expected_updated_at is null or cardinality(p_item_ids) is null
    or cardinality(p_item_ids)=0 or array_position(p_item_ids,null) is not null
    or (select count(distinct item) from unnest(p_item_ids) item) <> cardinality(p_item_ids)
    or p_outcome not in ('completed','no_answer') or p_outcome is null
    or length(btrim(coalesce(p_notes,''))) not between 1 and 2000
    or (p_outcome='no_answer' and (p_follow_up_at is null or p_follow_up_at <= now()))
    or (p_outcome='completed' and p_follow_up_at is not null) then
    raise exception 'Choose checkpoints and enter a note and valid outcome.' using errcode='22023';
  end if;
  select email into actor_name from public.agency_members where user_id=p_actor and active;
  if not found then raise exception 'Active team membership is required.' using errcode='42501'; end if;
  select g.account_id into v_account_id from public.policy_checkin_groups g where g.task_id=p_task;
  if not found then raise exception 'Check-in task not found.' using errcode='P0002'; end if;
  perform 1 from public.clients c where c.id=v_account_id for update;
  perform 1 from public.policy_checkin_groups g where g.task_id=p_task and g.active for update;
  if not found then raise exception 'This check-in is no longer open.' using errcode='40001'; end if;
  select * into task from public.tasks where id=p_task for update;
  if not found or task.status <> 'open' or task.updated_at is distinct from p_expected_updated_at then
    raise exception 'This check-in changed. Refresh and retry.' using errcode='40001';
  end if;
  if (select count(*) from public.policy_checkin_items i
    where i.task_id=p_task and i.status='open' and i.id=any(p_item_ids)) <> cardinality(p_item_ids) then
    raise exception 'A selected checkpoint changed. Refresh and retry.' using errcode='40001';
  end if;
  perform 1 from public.policies p where p.id in (
    select i.policy_id from public.policy_checkin_items i where i.task_id=p_task and i.id=any(p_item_ids)
  ) order by p.id for share;
  if exists (select 1 from public.policy_checkin_items i join public.policies p on p.id=i.policy_id
    where i.id=any(p_item_ids) and (p.effective_date is distinct from i.term_start
      or coalesce(p.renewal_date,p.expiration_date) is distinct from i.term_end
      or coalesce(p.client_id,p.account_id) is distinct from v_account_id
      or lower(coalesce(p.status,'')) not in ('active','issued','bound','in_force','inforce')
      or exists (select 1 from public.renewal_reviews r where r.policy_id=i.policy_id and r.renewal_term=i.term_end
        and r.status in ('retained','renewed','non_renewed','cancelled')))) then
    raise exception 'A policy term changed. Refresh the check-in before saving.' using errcode='40001';
  end if;
  insert into public.policy_checkin_attempts(task_id,item_ids,actor_id,outcome,notes,follow_up_at)
    values(p_task,p_item_ids,p_actor,p_outcome,btrim(p_notes),p_follow_up_at);
  if p_outcome='completed' then
    update public.policy_checkin_items set status='completed' where id=any(p_item_ids) and task_id=p_task;
  else
    update public.policy_checkin_items set due_at=p_follow_up_at where id=any(p_item_ids) and task_id=p_task;
  end if;
  select count(*),min(due_at) into remaining,due from public.policy_checkin_items where task_id=p_task and status='open';
  insert into public.client_activities(client_id,activity_type,title,body,metadata,occurred_at)
    values(v_account_id,'policy_checkin',case when p_outcome='completed' then 'Policy check-in completed' else 'Policy check-in: no answer' end,
      btrim(p_notes),jsonb_build_object('task_id',p_task,'item_ids',p_item_ids,'actor_id',p_actor,
        'outcome',p_outcome,'follow_up_at',p_follow_up_at),clock_timestamp());
  if remaining=0 then
    update public.policy_checkin_groups set active=false where task_id=p_task;
    perform set_config('crm.policy_checkin_transition',p_task::text,true);
    update public.tasks set status='completed',updated_by=actor_name where id=p_task;
    perform set_config('crm.policy_checkin_transition','',true);
  else
    perform set_config('crm.policy_checkin_transition',p_task::text,true);
    update public.tasks set due_date=due,updated_by=actor_name,
      priority=case when due <= now() + interval '10 days' then 'high' else 'medium' end where id=p_task;
    perform set_config('crm.policy_checkin_transition','',true);
  end if;
  return jsonb_build_object('remaining',remaining,'status',case when remaining=0 then 'completed' else 'open' end);
end;
$$;

create function public.reconcile_policy_checkin(p_account uuid,p_today date)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  account public.clients%rowtype;
  grp public.policy_checkin_groups%rowtype;
  task public.tasks%rowtype;
  owner_name text;
  due timestamptz;
  superseded integer;
  remaining integer;
  new_assignee text;
begin
  if p_account is null or p_today is null then raise exception 'A valid account and date are required.' using errcode='22023'; end if;
  select * into account from public.clients where id=p_account for update;
  if not found then raise exception 'Account not found.' using errcode='P0002'; end if;
  select * into grp from public.policy_checkin_groups where account_id=p_account and active for update;
  if not found then return jsonb_build_object('superseded',0,'closed',false); end if;
  select * into task from public.tasks where id=grp.task_id for update;
  if not found or task.status <> 'open' then raise exception 'The check-in task is inconsistent.' using errcode='23514'; end if;
  perform 1 from public.policies p where p.id in (
    select i.policy_id from public.policy_checkin_items i where i.task_id=grp.task_id and i.status='open'
  ) order by p.id for share;
  update public.policy_checkin_items i set status='superseded'
    where i.task_id=grp.task_id and i.status='open' and exists (
      select 1 from public.policies p where p.id=i.policy_id
        and (p.effective_date is distinct from i.term_start
          or coalesce(p.renewal_date,p.expiration_date) is distinct from i.term_end
          or coalesce(p.client_id,p.account_id) is distinct from p_account
          or lower(coalesce(p.status,'')) not in ('active','issued','bound','in_force','inforce')
          or i.term_end <= p_today
          or exists (select 1 from public.renewal_reviews r where r.policy_id=i.policy_id and r.renewal_term=i.term_end
            and r.status in ('retained','renewed','non_renewed','cancelled')))
    );
  get diagnostics superseded = row_count;
  select count(*),min(due_at) into remaining,due from public.policy_checkin_items where task_id=grp.task_id and status='open';
  if remaining=0 then
    if superseded=0 then raise exception 'The check-in task has no open checkpoints.' using errcode='23514'; end if;
    update public.policy_checkin_groups set active=false where task_id=grp.task_id;
    perform set_config('crm.policy_checkin_transition',grp.task_id::text,true);
    update public.tasks set status='completed',updated_by='Policy check-in automation' where id=grp.task_id;
    perform set_config('crm.policy_checkin_transition','',true);
    insert into public.client_activities(client_id,activity_type,title,body,metadata,occurred_at)
      values(p_account,'policy_checkin','Policy check-in closed',
        'The policy term ended, changed, or its renewal was resolved; no client contact was recorded.',
        jsonb_build_object('task_id',grp.task_id,'superseded',superseded),clock_timestamp());
    return jsonb_build_object('superseded',superseded,'closed',true);
  end if;
  select email into owner_name from public.agency_members where user_id=account.agent_user_id and active;
  new_assignee := case when not grp.assignment_manual then owner_name else task.assignee end;
  if superseded > 0 or new_assignee is distinct from task.assignee then
    perform set_config('crm.policy_checkin_transition',grp.task_id::text,true);
    update public.tasks set due_date=due,assignee=new_assignee where id=grp.task_id;
    perform set_config('crm.policy_checkin_transition','',true);
  end if;
  if account.agent_user_id is distinct from grp.owner_user_id or owner_name is distinct from grp.owner_label then
    update public.policy_checkin_groups set owner_user_id=account.agent_user_id,owner_label=owner_name where task_id=grp.task_id;
  end if;
  return jsonb_build_object('superseded',superseded,'closed',false);
end;
$$;

create function public.reopen_policy_checkin(p_task uuid,p_actor uuid,p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path=public as $$
declare
  v_account_id uuid;
  task public.tasks%rowtype;
  last_items uuid[];
  actor_name text;
begin
  select email into actor_name from public.agency_members where user_id=p_actor and active;
  if not found then raise exception 'Active team membership is required.' using errcode='42501'; end if;
  select g.account_id into v_account_id from public.policy_checkin_groups g where g.task_id=p_task;
  if not found then raise exception 'Check-in task not found.' using errcode='P0002'; end if;
  perform 1 from public.clients c where c.id=v_account_id for update;
  perform 1 from public.policy_checkin_groups g where g.task_id=p_task and not g.active for update;
  if not found then raise exception 'This check-in changed. Refresh and retry.' using errcode='40001'; end if;
  select * into task from public.tasks where id=p_task for update;
  if not found or p_expected_updated_at is null or task.status <> 'completed'
    or task.updated_at is distinct from p_expected_updated_at then
    raise exception 'This check-in changed. Refresh and retry.' using errcode='40001';
  end if;
  if exists (select 1 from public.policy_checkin_groups g where g.account_id=v_account_id and g.active) then
    raise exception 'An open check-in already exists for this account.' using errcode='23505';
  end if;
  select item_ids into last_items from public.policy_checkin_attempts
    where task_id=p_task and outcome='completed' order by created_at desc,id desc limit 1;
  perform 1 from public.policies p where p.id in (
    select i.policy_id from public.policy_checkin_items i where i.task_id=p_task and i.id=any(last_items)
  ) order by p.id for share;
  if last_items is null or exists (
    select 1 from public.policy_checkin_items i join public.policies p on p.id=i.policy_id
    where i.id=any(last_items) and (i.task_id<>p_task or i.status<>'completed'
      or p.effective_date is distinct from i.term_start or coalesce(p.renewal_date,p.expiration_date) is distinct from i.term_end
      or coalesce(p.client_id,p.account_id) is distinct from v_account_id
      or lower(coalesce(p.status,'')) not in ('active','issued','bound','in_force','inforce')
      or exists (select 1 from public.renewal_reviews r where r.policy_id=i.policy_id and r.renewal_term=i.term_end
        and r.status in ('retained','renewed','non_renewed','cancelled')))
  ) then raise exception 'The policy term changed. Review the current policy before reopening.' using errcode='40001'; end if;
  update public.policy_checkin_items set status='open',due_at=clock_timestamp()
    where task_id=p_task and id=any(last_items);
  if not found then raise exception 'The checkpoints could not be reopened.' using errcode='40001'; end if;
  update public.policy_checkin_groups set active=true where task_id=p_task;
  perform set_config('crm.policy_checkin_transition',p_task::text,true);
  update public.tasks set status='open',due_date=clock_timestamp(),updated_by=actor_name where id=p_task;
  perform set_config('crm.policy_checkin_transition','',true);
  insert into public.client_activities(client_id,activity_type,title,body,metadata,occurred_at)
    values(v_account_id,'policy_checkin','Policy check-in reopened',null,
      jsonb_build_object('task_id',p_task,'item_ids',last_items,'actor_id',p_actor),clock_timestamp());
end;
$$;

revoke all on function public.queue_policy_checkins(uuid,uuid,date,date,date,jsonb,integer) from public,anon,authenticated;
grant execute on function public.queue_policy_checkins(uuid,uuid,date,date,date,jsonb,integer) to service_role;
revoke all on function public.record_policy_checkin(uuid,uuid,timestamptz,uuid[],text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.record_policy_checkin(uuid,uuid,timestamptz,uuid[],text,text,timestamptz) to service_role;
revoke all on function public.reconcile_policy_checkin(uuid,date) from public,anon,authenticated;
grant execute on function public.reconcile_policy_checkin(uuid,date) to service_role;
revoke all on function public.reopen_policy_checkin(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.reopen_policy_checkin(uuid,uuid,timestamptz) to service_role;
revoke all on function public.save_policy_checkin_settings(uuid,integer,boolean,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.save_policy_checkin_settings(uuid,integer,boolean,jsonb,jsonb) to service_role;

create or replace function public.queue_crm_heartbeat()
returns bigint language plpgsql security definer set search_path=public as $$
declare endpoint text; bearer_secret text; request_id bigint; job text;
begin
  select decrypted_secret into endpoint from vault.decrypted_secrets where name='crm_heartbeat_endpoint';
  select decrypted_secret into bearer_secret from vault.decrypted_secrets where name='crm_heartbeat_authorization';
  if endpoint is distinct from 'https://shield-assurance-crm.vercel.app/api/cron/heartbeat' or nullif(bearer_secret,'') is null then
    raise exception 'CRM heartbeat credentials are not configured' using errcode='P0002';
  end if;
  foreach job in array array['scheduled-messages','follow-up-routine','outreach','renewal-radar','policy-checkins','website-intake','internal-actions','custom-workflows'] loop
    if job='policy-checkins' and not (select enabled from public.policy_checkin_settings where id=1) then continue; end if;
    select net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||bearer_secret),
      body:=jsonb_build_object('job',job),timeout_milliseconds:=65000) into request_id;
  end loop;
  return request_id;
end;
$$;
revoke all on function public.queue_crm_heartbeat() from public,anon,authenticated;
grant execute on function public.queue_crm_heartbeat() to service_role;
notify pgrst,'reload schema';
commit;
