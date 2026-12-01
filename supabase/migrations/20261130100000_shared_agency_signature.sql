begin;

create table public.agency_email_signature (
  id integer primary key default 1 check (id = 1),
  body text not null check (length(body) between 1 and 2000),
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and octet_length(rows::text) <= 100000),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);
alter table public.agency_email_signature enable row level security;
revoke all on public.agency_email_signature from public, anon, authenticated;
grant select on public.agency_email_signature to service_role;

create function public.save_agency_email_signature(p_actor uuid, p_body text, p_rows jsonb, p_revision integer)
returns integer language plpgsql security definer set search_path = public as $$
declare next_revision integer;
begin
  if not public.team_has_permission(p_actor, 'agency.manage', 'agency') then
    raise exception 'Agency management permission is required.' using errcode = '42501';
  end if;
  if p_body is null or length(trim(p_body)) = 0 or length(p_body) > 2000
    or p_rows is null or jsonb_typeof(p_rows) <> 'array' or octet_length(p_rows::text) > 100000 then
    raise exception 'Invalid signature.' using errcode = '22023';
  end if;
  if p_revision = 0 then
    insert into public.agency_email_signature(id, body, rows) values (1, p_body, p_rows)
      on conflict do nothing returning revision into next_revision;
  else
    update public.agency_email_signature set body = p_body, rows = p_rows,
      revision = revision + 1, updated_at = clock_timestamp()
      where id = 1 and revision = p_revision returning revision into next_revision;
  end if;
  if next_revision is null then
    raise exception 'The agency signature changed. Reload before saving.' using errcode = '40001';
  end if;
  return next_revision;
end;
$$;
revoke all on function public.save_agency_email_signature(uuid, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.save_agency_email_signature(uuid, text, jsonb, integer) to service_role;

create table public.email_signature_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  use_personal boolean not null default false,
  display_name text not null default '' check (length(display_name) <= 120),
  job_title text not null default '' check (length(job_title) <= 120)
);
alter table public.email_signature_preferences enable row level security;
revoke all on public.email_signature_preferences from public, anon, authenticated;
grant select, insert, update on public.email_signature_preferences to service_role;

notify pgrst, 'reload schema';
commit;
