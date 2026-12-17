begin;

create table public.lead_opportunity_decisions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  suggestion_type text not null check (suggestion_type in
    ('requested_coverage','personal_auto','commercial_auto','property','equipment','workers_comp','missing_coverage')),
  evidence_key text not null check (evidence_key ~ '^[0-9a-f]{64}$'),
  disposition text not null check (disposition in ('reviewed','qualified','outside_coverage','not_suitable','follow_up')),
  notes text not null default '' check (length(notes) <= 2000),
  revision integer not null default 1,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  invalidated_by_merge_at timestamptz,
  unique(lead_id, suggestion_type)
);
create table public.lead_opportunity_decision_history (
  id bigint generated always as identity primary key,
  decision_id uuid not null references public.lead_opportunity_decisions(id) on delete cascade,
  snapshot jsonb not null,
  recorded_at timestamptz not null default now()
);
create table public.lead_opportunity_evidence_locks (
  subject_type text not null check (subject_type in ('lead','account')),
  subject_id uuid not null,
  revision bigint not null default 0,
  primary key(subject_type, subject_id)
);

create function public.lock_lead_opportunity_asset_evidence() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  subject record;
  linked_account uuid;
begin
  perform id from public.leads
    where id in (case when tg_op <> 'INSERT' then old.lead_id end,
      case when tg_op <> 'DELETE' then new.lead_id end)
    order by id for no key update;
  if tg_op <> 'DELETE' and new.lead_id is not null then
    select account_id into linked_account from public.leads where id=new.lead_id;
    if new.client_id is not null and linked_account is distinct from new.client_id then
      raise exception 'The lead and account do not own the same record.' using errcode='23514';
    end if;
    new.client_id := coalesce(linked_account,new.client_id);
  end if;
  perform id from public.clients
    where id in (case when tg_op <> 'INSERT' then old.client_id end,
      case when tg_op <> 'DELETE' then new.client_id end)
    order by id for no key update;
  for subject in
    select distinct x.subject_type, x.subject_id from (
      values
        ('lead', case when tg_op <> 'INSERT' then old.lead_id end),
        ('account', case when tg_op <> 'INSERT' then old.client_id end),
        ('lead', case when tg_op <> 'DELETE' then new.lead_id end),
        ('account', case when tg_op <> 'DELETE' then new.client_id end)
    ) as x(subject_type, subject_id)
    where x.subject_id is not null order by x.subject_type, x.subject_id
  loop
    insert into public.lead_opportunity_evidence_locks(subject_type,subject_id,revision)
      values(subject.subject_type,subject.subject_id,1)
      on conflict(subject_type,subject_id) do update
      set revision = lead_opportunity_evidence_locks.revision + 1;
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger zz_lead_opportunity_asset_evidence_lock before insert or update or delete on public.client_assets
  for each row execute function public.lock_lead_opportunity_asset_evidence();

create function public.cleanup_lead_opportunity_evidence_lock() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  delete from public.lead_opportunity_evidence_locks
    where subject_type=case when tg_table_name='leads' then 'lead' else 'account' end and subject_id=old.id;
  return old;
end;
$$;
create trigger zz_lead_opportunity_lock_cleanup after delete on public.leads
  for each row execute function public.cleanup_lead_opportunity_evidence_lock();
create trigger zz_lead_opportunity_lock_cleanup after delete on public.clients
  for each row execute function public.cleanup_lead_opportunity_evidence_lock();

create function public.merge_lead_opportunity_decision() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  target_id uuid;
begin
  if new.lead_id is not distinct from old.lead_id then return new; end if;
  select id into target_id from public.lead_opportunity_decisions
    where lead_id=new.lead_id and suggestion_type=new.suggestion_type and id<>old.id for update;
  if target_id is not null then
    update public.lead_opportunity_decision_history set decision_id=target_id where decision_id=old.id;
    update public.lead_opportunity_decisions set invalidated_by_merge_at=clock_timestamp() where id=target_id;
    delete from public.lead_opportunity_decisions where id=old.id;
    return null;
  end if;
  new.invalidated_by_merge_at := clock_timestamp();
  return new;
end;
$$;
create trigger lead_opportunity_decision_merge before update of lead_id on public.lead_opportunity_decisions
  for each row execute function public.merge_lead_opportunity_decision();

create function public.save_lead_opportunity_decision(
  p_lead_id uuid, p_actor uuid, p_lead_scope text, p_account_scope text,
  p_active_statuses text[], p_lead_snapshot jsonb, p_account_visible boolean, p_assets jsonb,
  p_suggestion_type text, p_evidence_key text, p_disposition text, p_notes text, p_revision integer
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  initial_account uuid;
  current_lead public.leads%rowtype;
  current_account public.clients%rowtype;
  current_account_visible boolean := false;
  current_assets jsonb;
  saved public.lead_opportunity_decisions%rowtype;
  subject record;
begin
  if p_lead_scope is null or p_lead_scope not in ('agency','assigned')
    or p_account_scope is null or p_account_scope not in ('agency','assigned','none')
    or p_actor is null or p_active_statuses is null then
    raise exception using errcode='22023', message='Choose a valid record scope.';
  end if;
  select * into current_lead from public.leads where id=p_lead_id for no key update;
  if not found or current_lead.archived_at is not null or not (current_lead.status=any(p_active_statuses))
    or (p_lead_scope='assigned' and current_lead.agent_user_id is distinct from p_actor
      and current_lead.csr_user_id is distinct from p_actor) then
    raise exception using errcode='P0002', message='Lead not found or not assigned to you.';
  end if;
  initial_account := current_lead.account_id;
  if initial_account is not null then
    select * into current_account from public.clients where id=initial_account for no key update;
    if found then
      current_account_visible := p_account_scope='agency' or (p_account_scope='assigned'
        and (current_account.agent_user_id=p_actor or current_account.csr_user_id=p_actor));
      current_account_visible := coalesce(current_account_visible,false);
    end if;
  end if;
  for subject in
    select x.subject_type,x.subject_id from (values ('lead',p_lead_id),('account',initial_account))
      as x(subject_type,subject_id) where x.subject_id is not null order by x.subject_type,x.subject_id
  loop
    insert into public.lead_opportunity_evidence_locks(subject_type,subject_id)
      values(subject.subject_type,subject.subject_id)
      on conflict(subject_type,subject_id) do update set revision=lead_opportunity_evidence_locks.revision;
  end loop;
  if p_account_visible is distinct from current_account_visible
    or p_lead_snapshot is distinct from jsonb_build_object(
      'account_id',current_lead.account_id,'primary_coverage',current_lead.primary_coverage,
      'line_of_business',current_lead.line_of_business,'form_payload',current_lead.form_payload) then
    raise exception using errcode='40001', message='This opportunity changed. Refresh before saving.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'asset_type',asset_type) order by id),'[]'::jsonb)
    into current_assets from public.client_assets
    where archived_at is null and (
      (lead_id=p_lead_id and (initial_account is null or current_account_visible)
        and (client_id is null or (client_id=initial_account and current_account_visible)))
      or (current_account_visible and client_id=initial_account)
    );
  if p_assets is distinct from current_assets then
    raise exception using errcode='40001', message='This opportunity changed. Refresh before saving.';
  end if;
  if p_revision is null then
    insert into public.lead_opportunity_decisions(lead_id,suggestion_type,evidence_key,disposition,notes,updated_by)
      values(p_lead_id,p_suggestion_type,p_evidence_key,p_disposition,p_notes,p_actor) returning * into saved;
  else
    update public.lead_opportunity_decisions
      set evidence_key=p_evidence_key,disposition=p_disposition,notes=p_notes,updated_by=p_actor,invalidated_by_merge_at=null
      where lead_id=p_lead_id and suggestion_type=p_suggestion_type and revision=p_revision returning * into saved;
    if not found then
      raise exception using errcode='40001', message='This opportunity changed. Refresh before saving.';
    end if;
  end if;
  return jsonb_build_object('id',saved.id,'revision',saved.revision);
end;
$$;
create function public.version_lead_opportunity_decision() returns trigger
language plpgsql set search_path=public as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
create function public.audit_lead_opportunity_decision() returns trigger
language plpgsql set search_path=public as $$
begin
  insert into public.lead_opportunity_decision_history(decision_id,snapshot) values(new.id,to_jsonb(new));
  return new;
end;
$$;
create trigger lead_opportunity_decision_version before update on public.lead_opportunity_decisions
  for each row execute function public.version_lead_opportunity_decision();
create trigger lead_opportunity_decision_audit after insert or update on public.lead_opportunity_decisions
  for each row execute function public.audit_lead_opportunity_decision();
alter table public.lead_opportunity_decisions enable row level security;
alter table public.lead_opportunity_decision_history enable row level security;
alter table public.lead_opportunity_evidence_locks enable row level security;
revoke all on public.lead_opportunity_decisions, public.lead_opportunity_decision_history, public.lead_opportunity_evidence_locks from public, anon, authenticated;
grant select,insert,update on public.lead_opportunity_decisions to service_role;
grant select,insert on public.lead_opportunity_decision_history to service_role;
grant select,insert,update on public.lead_opportunity_evidence_locks to service_role;
grant usage,select on sequence public.lead_opportunity_decision_history_id_seq to service_role;
revoke all on function public.audit_lead_opportunity_decision() from public, anon, authenticated;
revoke all on function public.version_lead_opportunity_decision() from public, anon, authenticated;
revoke all on function public.lock_lead_opportunity_asset_evidence() from public, anon, authenticated;
revoke all on function public.cleanup_lead_opportunity_evidence_lock() from public, anon, authenticated;
revoke all on function public.merge_lead_opportunity_decision() from public, anon, authenticated;
revoke all on function public.save_lead_opportunity_decision(uuid,uuid,text,text,text[],jsonb,boolean,jsonb,text,text,text,text,integer)
  from public, anon, authenticated;
grant execute on function public.save_lead_opportunity_decision(uuid,uuid,text,text,text[],jsonb,boolean,jsonb,text,text,text,text,integer)
  to service_role;
notify pgrst,'reload schema';
commit;
