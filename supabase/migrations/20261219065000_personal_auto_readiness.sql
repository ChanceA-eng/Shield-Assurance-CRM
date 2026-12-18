begin;

create table public.personal_auto_readiness_decisions (
  id uuid primary key default gen_random_uuid(),
  record_type text not null check (record_type in ('lead','client')),
  record_id uuid not null,
  lead_id uuid references public.leads(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  linked_client_id uuid references public.clients(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  decision text not null check (decision in ('ready','exception')),
  reason text,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  snapshot jsonb not null check (jsonb_typeof(snapshot)='object'),
  created_at timestamptz not null default clock_timestamp(),
  check ((record_type='lead' and lead_id is not null and lead_id=record_id and client_id is null)
    or (record_type='client' and client_id is not null and client_id=record_id and lead_id is null)),
  check ((decision='ready' and reason is null) or (decision='exception' and reason is not null and length(btrim(reason)) between 1 and 2000))
);
create index personal_auto_decisions_record on public.personal_auto_readiness_decisions(record_type,record_id,created_at desc,id desc);
alter table public.personal_auto_readiness_decisions enable row level security;
revoke all on public.personal_auto_readiness_decisions from public,anon,authenticated,service_role;
grant select on public.personal_auto_readiness_decisions to service_role;

create function public.personal_auto_decision_repoint() returns trigger
language plpgsql set search_path=public as $$
begin
  if new.lead_id is distinct from old.lead_id then
    new.record_id:=new.lead_id;
    select account_id into new.linked_client_id from leads where id=new.lead_id;
  end if;
  return new;
end $$;
create trigger personal_auto_decision_repoint before update of lead_id
  on public.personal_auto_readiness_decisions for each row execute function public.personal_auto_decision_repoint();

create function public.personal_auto_decision_scope(p_actor uuid,p_type text,p_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare member agency_members; lead leads; account clients;
begin
  select * into member from agency_members where user_id=p_actor and active;
  if not found or member.role not in ('owner','admin','agent') then
    raise exception 'An active owner, administrator, or assigned agent is required.' using errcode='42501';
  end if;
  if p_type='lead' then
    select * into lead from leads where id=p_id for share;
    if not found then raise exception 'Lead not found.' using errcode='P0002'; end if;
    if member.role='agent' and p_actor is distinct from lead.agent_user_id and p_actor is distinct from lead.csr_user_id then
      raise exception 'This lead is not assigned to you.' using errcode='42501';
    end if;
    if lead.account_id is not null then
      select * into account from clients where id=lead.account_id for share;
      if not found then raise exception 'Linked account not found.' using errcode='P0002'; end if;
    end if;
  elsif p_type='client' then
    select * into account from clients where id=p_id for share;
    if not found then raise exception 'Account not found.' using errcode='P0002'; end if;
    if member.role='agent' and p_actor is distinct from account.agent_user_id and p_actor is distinct from account.csr_user_id then
      raise exception 'This account is not assigned to you.' using errcode='42501';
    end if;
  else raise exception 'Choose a lead or account.' using errcode='22023'; end if;
  return jsonb_build_object('client_id',account.id);
end $$;

create function public.record_personal_auto_decision(p_actor uuid,p_type text,p_id uuid,p_client uuid,p_actor_name text,
  p_decision text,p_reason text,p_fingerprint text,p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare scope jsonb; saved personal_auto_readiness_decisions;
begin
  scope:=personal_auto_decision_scope(p_actor,p_type,p_id);
  if (scope->>'client_id')::uuid is distinct from p_client then
    raise sqlstate 'PT409' using message='The linked account changed. Refresh the review before saving.';
  end if;
  if p_decision not in ('ready','exception') or p_decision is null
    or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$'
    or p_actor_name is null or length(btrim(p_actor_name)) not between 1 and 300
    or jsonb_typeof(p_snapshot) is distinct from 'object'
    or (p_decision='exception' and (p_reason is null or length(btrim(p_reason)) not between 1 and 2000))
    or (p_decision='ready' and p_reason is not null) then
    raise exception 'Provide a valid decision and exception reason.' using errcode='22023';
  end if;
  insert into personal_auto_readiness_decisions(record_type,record_id,lead_id,client_id,linked_client_id,actor_id,actor_name,decision,reason,fingerprint,snapshot)
    values(p_type,p_id,case when p_type='lead' then p_id end,case when p_type='client' then p_id end,p_client,p_actor,btrim(p_actor_name),
      p_decision,case when p_reason is null then null else btrim(p_reason) end,p_fingerprint,p_snapshot)
    returning * into saved;
  return to_jsonb(saved);
end $$;

revoke all on function public.personal_auto_decision_scope(uuid,text,uuid),
  public.record_personal_auto_decision(uuid,text,uuid,uuid,text,text,text,text,jsonb) from public,anon,authenticated;
revoke all on function public.personal_auto_decision_repoint() from public,anon,authenticated;
grant execute on function public.personal_auto_decision_scope(uuid,text,uuid),
  public.record_personal_auto_decision(uuid,text,uuid,uuid,text,text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
