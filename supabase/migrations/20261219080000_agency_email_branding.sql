begin;

create table public.agency_email_brand (
  id integer primary key default 1 check (id=1),
  design jsonb not null check(jsonb_typeof(design)='object' and octet_length(design::text)<=24000),
  updated_at timestamptz not null default now()
);
alter table public.agency_email_brand enable row level security;
revoke all on public.agency_email_brand from public,anon,authenticated;
grant select on public.agency_email_brand to service_role;

insert into public.agency_email_brand(id,design,updated_at)
select 1,b.design,b.updated_at
from public.email_brand_designs b
join public.agency_members m on m.user_id=b.user_id
where m.active and m.role='owner'
order by b.updated_at desc
limit 1
on conflict(id) do nothing;

create or replace function public.save_email_brand(p_actor uuid,p_design jsonb) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not public.team_has_permission(p_actor,'agency.manage','agency') then
    raise exception 'Agency management permission is required.' using errcode='42501';
  end if;
  if p_design is null then
    delete from public.agency_email_brand where id=1;
  else
    insert into public.agency_email_brand(id,design) values(1,p_design)
    on conflict(id) do update set design=excluded.design,updated_at=now();
  end if;
end;
$$;
revoke all on function public.save_email_brand(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_email_brand(uuid,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
