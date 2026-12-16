begin;

create table public.retention_center_settings (
  id integer primary key check (id = 1),
  premium_percent numeric(7,2) not null default 10 check (premium_percent >= 0 and premium_percent <= 10000),
  premium_dollars numeric(14,2) check (premium_dollars is null or premium_dollars >= 0),
  revision integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.retention_center_settings(id) values (1);

create table public.retention_renewal_offers (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.clients(id) on delete restrict,
  policy_id uuid not null references public.policies(id) on delete restrict,
  renewal_term date not null,
  carrier text not null check (length(trim(carrier)) between 1 and 160),
  premium numeric(14,2) not null check (premium >= 0),
  effective_date date not null,
  expiration_date date not null check (expiration_date > effective_date),
  limits text not null default '' check (length(limits) <= 4000),
  deductibles text not null default '' check (length(deductibles) <= 4000),
  source_reference text not null check (length(trim(source_reference)) between 1 and 500),
  revision integer not null default 1,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(policy_id, renewal_term)
);
create index retention_offers_account on public.retention_renewal_offers(account_id, policy_id);

create table public.retention_opportunity_decisions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.clients(id) on delete restrict,
  suggestion_type text not null,
  evidence_key text not null check (length(evidence_key) = 64),
  disposition text not null check (disposition in ('reviewed','qualified','outside_coverage','not_suitable','follow_up')),
  notes text not null default '' check (length(notes) <= 2000),
  assigned_to uuid not null,
  revision integer not null default 1,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  unique(account_id, suggestion_type)
);

create function public.validate_retention_offer() returns trigger
language plpgsql set search_path=public as $$
declare source_policy public.policies%rowtype;
begin
  select * into source_policy from public.policies where id = new.policy_id for share;
  if source_policy.id is null or source_policy.client_id is distinct from new.account_id
    or coalesce(source_policy.account_id, source_policy.client_id) is distinct from new.account_id
    or coalesce(source_policy.renewal_date, source_policy.expiration_date) is distinct from new.renewal_term then
    raise exception 'The policy term changed. Refresh before saving.' using errcode = '40001';
  end if;
  return new;
end;
$$;
create trigger retention_offers_validate before insert or update on public.retention_renewal_offers
  for each row execute function public.validate_retention_offer();

create table public.retention_center_audit (
  id bigint generated always as identity primary key,
  record_type text not null,
  record_key text not null,
  snapshot jsonb not null,
  actor_id uuid,
  recorded_at timestamptz not null default now()
);

create function public.audit_retention_center() returns trigger
language plpgsql set search_path=public as $$
declare key text;
begin
  if tg_op = 'UPDATE' then
    new.revision := old.revision + 1;
    new.updated_at := clock_timestamp();
  end if;
  key := new.id::text;
  insert into public.retention_center_audit(record_type,record_key,snapshot,actor_id)
    values(tg_table_name,key,to_jsonb(new),new.updated_by);
  return new;
end;
$$;
create trigger retention_settings_audit before insert or update on public.retention_center_settings
  for each row execute function public.audit_retention_center();
create trigger retention_offers_audit before insert or update on public.retention_renewal_offers
  for each row execute function public.audit_retention_center();
create trigger retention_decisions_audit before insert or update on public.retention_opportunity_decisions
  for each row execute function public.audit_retention_center();
alter table public.retention_center_settings enable row level security;
alter table public.retention_renewal_offers enable row level security;
alter table public.retention_opportunity_decisions enable row level security;
alter table public.retention_center_audit enable row level security;
revoke all on public.retention_center_settings, public.retention_renewal_offers,
  public.retention_opportunity_decisions, public.retention_center_audit from public, anon, authenticated;
grant all on public.retention_center_settings, public.retention_renewal_offers,
  public.retention_opportunity_decisions, public.retention_center_audit to service_role;
grant usage, select on sequence public.retention_center_audit_id_seq to service_role;
revoke all on function public.audit_retention_center() from public, anon, authenticated;
revoke all on function public.validate_retention_offer() from public, anon, authenticated;
notify pgrst,'reload schema';
commit;
