begin;

create table public.shared_opportunity_decisions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  account_id uuid not null references public.clients(id) on delete cascade,
  lead_type text not null check (lead_type in ('requested_coverage', 'personal_auto', 'property', 'commercial_auto', 'equipment', 'workers_comp')),
  account_type text not null check (
    (lead_type = 'requested_coverage' and account_type in ('home_auto','auto_home','personal_umbrella','commercial_auto',
      'commercial_property','commercial_liability','commercial_umbrella','inland_marine','bop_workers_comp'))
    or (lead_type = 'personal_auto' and account_type = 'home_auto')
    or (lead_type = 'property' and account_type = 'auto_home')
    or (lead_type = 'commercial_auto' and account_type = 'commercial_auto')
    or (lead_type = 'equipment' and account_type = 'inland_marine')
    or (lead_type = 'workers_comp' and account_type = 'bop_workers_comp')),
  lead_evidence text not null check (lead_evidence ~ '^[0-9a-f]{64}$'),
  account_evidence text not null check (account_evidence ~ '^[0-9a-f]{64}$'),
  lead_revision integer,
  account_revision integer,
  disposition text not null check (disposition in ('reviewed','qualified','outside_coverage','not_suitable','follow_up')),
  notes text not null default '' check (length(notes) <= 2000),
  revision integer not null default 1,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  invalidated_by_merge_at timestamptz,
  unique(lead_id, lead_type)
);

create table public.shared_opportunity_decision_history (
  id bigint generated always as identity primary key,
  decision_id uuid not null references public.shared_opportunity_decisions(id) on delete cascade,
  snapshot jsonb not null,
  recorded_at timestamptz not null default now()
);

create function public.version_shared_opportunity_decision() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
  if tg_op = 'UPDATE' then
    new.revision := old.revision + 1;
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;
create function public.audit_shared_opportunity_decision() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
  insert into public.shared_opportunity_decision_history(decision_id,snapshot) values(new.id,to_jsonb(new));
  return new;
end;
$$;
create trigger shared_opportunity_decision_version before update on public.shared_opportunity_decisions
  for each row execute function public.version_shared_opportunity_decision();
create trigger shared_opportunity_decision_audit after insert or update on public.shared_opportunity_decisions
  for each row execute function public.audit_shared_opportunity_decision();

create function public.merge_shared_opportunity_decision() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  target_id uuid;
begin
  if new.lead_id is not distinct from old.lead_id then return new; end if;
  select id into target_id from public.shared_opportunity_decisions
    where lead_id=new.lead_id and lead_type=new.lead_type and id<>old.id for update;
  if target_id is not null then
    update public.shared_opportunity_decision_history set decision_id=target_id where decision_id=old.id;
    update public.shared_opportunity_decisions set invalidated_by_merge_at=clock_timestamp() where id=target_id;
    delete from public.shared_opportunity_decisions where id=old.id;
    return null;
  end if;
  new.invalidated_by_merge_at := clock_timestamp();
  return new;
end;
$$;
create trigger shared_opportunity_decision_merge before update of lead_id on public.shared_opportunity_decisions
  for each row execute function public.merge_shared_opportunity_decision();

create function public.save_shared_opportunity_decision(
  p_lead_id uuid, p_account_id uuid, p_actor uuid, p_lead_scope text, p_account_scope text,
  p_lead_type text, p_account_type text, p_lead_evidence text, p_account_evidence text,
  p_lead_revision integer, p_account_revision integer, p_revision integer,
  p_disposition text, p_notes text
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  current_lead public.leads%rowtype;
  current_account public.clients%rowtype;
  local_lead_revision integer;
  local_account_revision integer;
  saved public.shared_opportunity_decisions%rowtype;
begin
  if p_actor is null or p_lead_scope not in ('agency','assigned') or p_account_scope not in ('agency','assigned')
    or p_lead_scope is null or p_account_scope is null then
    raise exception using errcode='22023', message='Choose a valid record scope.';
  end if;
  select * into current_lead from public.leads where id=p_lead_id for no key update;
  if not found or current_lead.account_id is distinct from p_account_id or current_lead.archived_at is not null
    or current_lead.status not in ('new','contacted','quoted')
    or (p_lead_scope='assigned' and current_lead.agent_user_id is distinct from p_actor
      and current_lead.csr_user_id is distinct from p_actor) then
    raise exception using errcode='40001', message='The linked opportunity changed. Refresh before saving.';
  end if;
  select * into current_account from public.clients where id=p_account_id for no key update;
  if not found or (p_account_scope='assigned' and current_account.agent_user_id is distinct from p_actor
      and current_account.csr_user_id is distinct from p_actor) then
    raise exception using errcode='40001', message='The linked opportunity changed. Refresh before saving.';
  end if;
  select revision into local_lead_revision from public.lead_opportunity_decisions
    where lead_id=p_lead_id and suggestion_type=p_lead_type for update;
  select revision into local_account_revision from public.retention_opportunity_decisions
    where account_id=p_account_id and suggestion_type=p_account_type for update;
  if local_lead_revision is distinct from p_lead_revision or local_account_revision is distinct from p_account_revision then
    raise exception using errcode='40001', message='A linked decision changed. Refresh before saving.';
  end if;
  if p_revision is null then
    insert into public.shared_opportunity_decisions(
      lead_id,account_id,lead_type,account_type,lead_evidence,account_evidence,lead_revision,account_revision,
      disposition,notes,updated_by)
    values(p_lead_id,p_account_id,p_lead_type,p_account_type,p_lead_evidence,p_account_evidence,p_lead_revision,
      p_account_revision,p_disposition,p_notes,p_actor) returning * into saved;
  else
    update public.shared_opportunity_decisions set account_id=p_account_id,account_type=p_account_type,
      lead_evidence=p_lead_evidence,account_evidence=p_account_evidence,lead_revision=p_lead_revision,
      account_revision=p_account_revision,disposition=p_disposition,notes=p_notes,updated_by=p_actor,invalidated_by_merge_at=null
      where lead_id=p_lead_id and lead_type=p_lead_type and revision=p_revision returning * into saved;
    if not found then
      raise exception using errcode='40001', message='This shared decision changed. Refresh before saving.';
    end if;
  end if;
  return jsonb_build_object('id',saved.id,'revision',saved.revision);
end;
$$;

create function public.save_shared_opportunity_decision_batch(
  p_account_id uuid, p_actor uuid, p_lead_scope text, p_account_scope text,
  p_entries jsonb, p_disposition text, p_notes text
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  item jsonb;
  saved jsonb;
  results jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception using errcode='22023', message='Choose linked opportunities.';
  end if;
  if (select count(*) <> count(distinct value->>'lead_id') from jsonb_array_elements(p_entries)) then
    raise exception using errcode='22023', message='Each linked lead must be unique.';
  end if;
  perform id from public.leads where id in (
    select (value->>'lead_id')::uuid from jsonb_array_elements(p_entries)) order by id for no key update;
  perform id from public.clients where id=p_account_id for no key update;
  for item in select value from jsonb_array_elements(p_entries) order by value->>'lead_id' loop
    saved := public.save_shared_opportunity_decision(
      (item->>'lead_id')::uuid,p_account_id,p_actor,p_lead_scope,p_account_scope,
      item->>'lead_type',item->>'account_type',item->>'lead_evidence',item->>'account_evidence',
      (item->>'lead_revision')::integer,(item->>'account_revision')::integer,(item->>'revision')::integer,
      p_disposition,p_notes);
    results := results || jsonb_build_array(jsonb_build_object('lead_id',item->>'lead_id','revision',(saved->>'revision')::integer));
  end loop;
  return results;
end;
$$;

alter table public.shared_opportunity_decisions enable row level security;
alter table public.shared_opportunity_decision_history enable row level security;
revoke all on public.shared_opportunity_decisions,public.shared_opportunity_decision_history from public,anon,authenticated;
grant all on public.shared_opportunity_decisions,public.shared_opportunity_decision_history to service_role;
grant usage,select on sequence public.shared_opportunity_decision_history_id_seq to service_role;
revoke all on function public.version_shared_opportunity_decision(),public.audit_shared_opportunity_decision()
  from public,anon,authenticated;
revoke all on function public.merge_shared_opportunity_decision() from public,anon,authenticated;
revoke all on function public.save_shared_opportunity_decision(uuid,uuid,uuid,text,text,text,text,text,text,integer,integer,integer,text,text)
  from public,anon,authenticated;
grant execute on function public.save_shared_opportunity_decision(uuid,uuid,uuid,text,text,text,text,text,text,integer,integer,integer,text,text)
  to service_role;
revoke all on function public.save_shared_opportunity_decision_batch(uuid,uuid,text,text,jsonb,text,text)
  from public,anon,authenticated;
grant execute on function public.save_shared_opportunity_decision_batch(uuid,uuid,text,text,jsonb,text,text)
  to service_role;
notify pgrst,'reload schema';
commit;
