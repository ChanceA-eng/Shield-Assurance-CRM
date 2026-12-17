begin;

create table public.agency_information (
  id integer primary key default 1 check (id = 1),
  address text not null default '' check (length(address) <= 500),
  email text not null default '' check (length(email) <= 254),
  naic text not null default '' check (length(naic) <= 100),
  ein text not null default '' check (length(ein) <= 100),
  license text not null default '' check (length(license) <= 200),
  phone text not null default '' check (length(phone) <= 50),
  alternate_phone text not null default '' check (length(alternate_phone) <= 50),
  websites text not null default '' check (length(websites) <= 2000),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);
alter table public.agency_information enable row level security;
revoke all on public.agency_information from public, anon, authenticated;
grant select on public.agency_information to service_role;

create function public.save_agency_information(p_actor uuid, p_details jsonb, p_revision integer)
returns integer language plpgsql security definer set search_path = public as $$
declare next_revision integer;
begin
  if not exists (select 1 from public.agency_members where user_id = p_actor and active and role in ('owner', 'admin'))
    or not public.team_has_permission(p_actor, 'agency.manage', 'agency') then
    raise exception 'Agency administrator access is required.' using errcode = '42501';
  end if;
  if p_details is null or jsonb_typeof(p_details) <> 'object'
    or p_details - array['address','email','naic','ein','license','phone','alternate_phone','websites'] <> '{}'::jsonb
    or exists (select 1 from unnest(array['address','email','naic','ein','license','phone','alternate_phone','websites']) k
      where jsonb_typeof(p_details -> k) is distinct from 'string')
    or length(p_details->>'address') > 500 or length(p_details->>'email') > 254
    or length(p_details->>'naic') > 100 or length(p_details->>'ein') > 100
    or length(p_details->>'license') > 200 or length(p_details->>'phone') > 50
    or length(p_details->>'alternate_phone') > 50 or length(p_details->>'websites') > 2000 then
    raise exception 'Invalid agency information.' using errcode = '22023';
  end if;
  if p_revision = 0 then
    insert into public.agency_information (address,email,naic,ein,license,phone,alternate_phone,websites)
      values (p_details->>'address',p_details->>'email',p_details->>'naic',p_details->>'ein',
        p_details->>'license',p_details->>'phone',p_details->>'alternate_phone',p_details->>'websites')
      on conflict do nothing returning revision into next_revision;
  else
    update public.agency_information set address=p_details->>'address', email=p_details->>'email',
      naic=p_details->>'naic', ein=p_details->>'ein', license=p_details->>'license',
      phone=p_details->>'phone', alternate_phone=p_details->>'alternate_phone',
      websites=p_details->>'websites', revision=revision+1, updated_at=clock_timestamp()
      where id=1 and revision=p_revision returning revision into next_revision;
  end if;
  if next_revision is null then
    raise exception 'Agency information changed. Reload before saving.' using errcode = '40001';
  end if;
  return next_revision;
end;
$$;
revoke all on function public.save_agency_information(uuid,jsonb,integer) from public, anon, authenticated;
grant execute on function public.save_agency_information(uuid,jsonb,integer) to service_role;
notify pgrst, 'reload schema';
commit;
