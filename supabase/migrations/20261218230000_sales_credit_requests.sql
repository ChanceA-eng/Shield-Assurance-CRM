begin;

create table public.sales_credit_requests (
  id uuid primary key,
  submitted_by uuid not null references public.agency_members(user_id),
  insured_name text not null check (length(btrim(insured_name)) between 1 and 200),
  policy_number text not null check (length(btrim(policy_number)) between 1 and 100),
  carrier text not null check (length(btrim(carrier)) between 1 and 200),
  bound_on date not null check (isfinite(bound_on)),
  written_premium numeric(12,2) not null check (written_premium >= 0),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.agency_members(user_id),
  reviewed_policy uuid,
  seller_user_id uuid references public.agency_members(user_id),
  decline_reason text,
  check ((status = 'pending' and reviewed_at is null and reviewed_by is null)
    or (status <> 'pending' and reviewed_at is not null and reviewed_by is not null))
);
create index sales_credit_requests_submitter_idx on public.sales_credit_requests(submitted_by, created_at desc, id);
create index sales_credit_requests_status_idx on public.sales_credit_requests(status, created_at desc, id);
alter table public.sales_credit_requests enable row level security;
revoke all on public.sales_credit_requests from public, anon, authenticated, service_role;
grant select on public.sales_credit_requests to service_role;

create function public.submit_sales_credit_request(
  p_actor uuid, p_id uuid, p_insured text, p_number text, p_carrier text, p_bound_on date, p_premium numeric
) returns uuid language plpgsql security definer set search_path=public as $$
declare existing public.sales_credit_requests%rowtype;
begin
  if not exists(select 1 from agency_members where user_id=p_actor and active) then
    raise exception 'An active agency membership is required.' using errcode='42501';
  end if;
  if p_id is null or length(btrim(coalesce(p_insured,''))) not between 1 and 200
    or length(btrim(coalesce(p_number,''))) not between 1 and 100
    or length(btrim(coalesce(p_carrier,''))) not between 1 and 200
    or p_bound_on is null or not isfinite(p_bound_on)
    or p_premium is null or p_premium < 0 or p_premium > 9999999999.99 or p_premium <> round(p_premium,2) then
    raise exception 'Enter valid policy and sales details.' using errcode='22023';
  end if;
  insert into sales_credit_requests(id,submitted_by,insured_name,policy_number,carrier,bound_on,written_premium)
    values(p_id,p_actor,btrim(p_insured),btrim(p_number),btrim(p_carrier),p_bound_on,p_premium)
    on conflict(id) do nothing;
  select * into existing from sales_credit_requests where id=p_id;
  if existing.submitted_by <> p_actor or existing.insured_name <> btrim(p_insured)
    or existing.policy_number <> btrim(p_number) or existing.carrier <> btrim(p_carrier)
    or existing.bound_on <> p_bound_on or existing.written_premium <> p_premium then
    raise exception 'This request was already used. Refresh and try again.' using errcode='40001';
  end if;
  return p_id;
end;
$$;

create function public.review_sales_credit_request(
  p_actor uuid, p_request uuid, p_outcome text, p_policy uuid, p_seller uuid, p_revision integer, p_reason text
) returns void language plpgsql security definer set search_path=public as $$
declare request_row public.sales_credit_requests%rowtype;
begin
  if not exists(select 1 from agency_members where user_id=p_actor and active and role in ('owner','admin')) then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;
  select * into request_row from sales_credit_requests where id=p_request for update;
  if not found then raise exception 'Request not found.' using errcode='P0002'; end if;
  if request_row.status <> 'pending' then raise exception 'This request was already reviewed. Refresh and try again.' using errcode='40001'; end if;
  if p_outcome = 'approved' then
    if p_policy is null or p_seller is null or p_revision is null then
      raise exception 'Choose a policy and selling agent.' using errcode='22023';
    end if;
    perform public.save_policy_sales_credit(p_actor,p_policy,p_seller,request_row.bound_on,request_row.written_premium,p_revision);
    update sales_credit_requests set status='approved',reviewed_at=now(),reviewed_by=p_actor,
      reviewed_policy=p_policy,seller_user_id=p_seller where id=p_request;
  elsif p_outcome = 'declined' then
    if length(btrim(coalesce(p_reason,''))) not between 1 and 500 then
      raise exception 'Enter a reason for declining.' using errcode='22023';
    end if;
    update sales_credit_requests set status='declined',reviewed_at=now(),reviewed_by=p_actor,
      decline_reason=btrim(p_reason) where id=p_request;
  else raise exception 'Choose an approval decision.' using errcode='22023';
  end if;
end;
$$;

revoke all on function public.submit_sales_credit_request(uuid,uuid,text,text,text,date,numeric),
  public.review_sales_credit_request(uuid,uuid,text,uuid,uuid,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.submit_sales_credit_request(uuid,uuid,text,text,text,date,numeric),
  public.review_sales_credit_request(uuid,uuid,text,uuid,uuid,integer,text) to service_role;
notify pgrst,'reload schema';
commit;
