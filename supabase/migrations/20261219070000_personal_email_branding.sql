begin;

create table public.email_brand_designs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  design jsonb not null check(jsonb_typeof(design)='object' and octet_length(design::text)<=24000),
  updated_at timestamptz not null default now()
);
alter table public.email_brand_designs enable row level security;
revoke all on public.email_brand_designs from public,anon,authenticated;
grant select on public.email_brand_designs to service_role;

create function public.save_email_brand(p_actor uuid,p_design jsonb) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.agency_members where user_id=p_actor and active) then
    raise exception 'Active membership is required.' using errcode='42501';
  end if;
  if p_design is null then
    delete from public.email_brand_designs where user_id=p_actor;
  else
    insert into public.email_brand_designs(user_id,design) values(p_actor,p_design)
    on conflict(user_id) do update set design=excluded.design,updated_at=now();
  end if;
end;
$$;
revoke all on function public.save_email_brand(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_email_brand(uuid,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
