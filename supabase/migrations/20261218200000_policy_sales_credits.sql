begin;

create table public.policy_sales_credits (
  policy_id uuid primary key references public.policies(id) on delete cascade,
  seller_user_id uuid references public.agency_members(user_id) on delete restrict,
  bound_on date not null,
  written_premium numeric(12,2) not null check (written_premium >= 0),
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references public.agency_members(user_id)
);

create index policy_sales_credits_bound_on_idx on public.policy_sales_credits(bound_on, policy_id);

create table public.policy_sales_credit_history (
  id bigint generated always as identity primary key,
  policy_id uuid not null,
  actor_id uuid not null references public.agency_members(user_id),
  previous jsonb,
  current jsonb not null,
  recorded_at timestamptz not null default now()
);

alter table public.policy_sales_credits enable row level security;
alter table public.policy_sales_credit_history enable row level security;
revoke all on public.policy_sales_credits, public.policy_sales_credit_history from public, anon, authenticated, service_role;
grant select on public.policy_sales_credits to service_role;

create function public.save_policy_sales_credit(
  p_actor uuid, p_policy uuid, p_seller uuid, p_bound_on date, p_premium numeric, p_revision integer
) returns jsonb language plpgsql security definer set search_path=public as $$
declare prior public.policy_sales_credits%rowtype; saved public.policy_sales_credits%rowtype;
begin
  if not exists(select 1 from public.agency_members where user_id=p_actor and active and role in ('owner','admin')) then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;
  if p_seller is not null and not exists(select 1 from public.agency_members where user_id=p_seller) then
    raise exception 'Select an agency member.' using errcode='22023';
  end if;
  if p_bound_on is null or not isfinite(p_bound_on) or p_premium is null or p_premium < 0
    or p_premium > 9999999999.99 or p_premium <> round(p_premium,2) or p_revision is null or p_revision < 0 then
    raise exception 'Enter a valid bind date and premium.' using errcode='22023';
  end if;
  perform 1 from public.policies where id=p_policy for update;
  if not found then raise exception 'Policy not found.' using errcode='P0002'; end if;
  select * into prior from public.policy_sales_credits where policy_id=p_policy;
  if coalesce(prior.revision,0) <> p_revision then
    raise exception 'Sales credit changed. Reload and try again.' using errcode='40001';
  end if;
  insert into public.policy_sales_credits(policy_id,seller_user_id,bound_on,written_premium,updated_by)
    values(p_policy,p_seller,p_bound_on,p_premium,p_actor)
  on conflict(policy_id) do update set seller_user_id=excluded.seller_user_id, bound_on=excluded.bound_on,
    written_premium=excluded.written_premium, revision=policy_sales_credits.revision+1,
    updated_at=now(), updated_by=excluded.updated_by
  returning * into saved;
  insert into public.policy_sales_credit_history(policy_id,actor_id,previous,current)
    values(p_policy,p_actor,case when prior.policy_id is null then null else to_jsonb(prior) end,to_jsonb(saved));
  return to_jsonb(saved);
end;
$$;
revoke all on function public.save_policy_sales_credit(uuid,uuid,uuid,date,numeric,integer) from public, anon, authenticated, service_role;
grant execute on function public.save_policy_sales_credit(uuid,uuid,uuid,date,numeric,integer) to service_role;
notify pgrst,'reload schema';
commit;
