begin;

alter table public.agency_members add column username text;

create function public.generate_member_username(p_email text) returns text
language plpgsql set search_path = public as $$
declare base text; candidate text; n integer := 1;
begin
  base := left(regexp_replace(lower(split_part(coalesce(p_email, ''), '@', 1)), '[^a-z0-9._-]', '', 'g'), 24);
  base := regexp_replace(base, '^[^a-z0-9]+', '');
  if length(base) < 3 then base := 'user' || base; end if;
  candidate := base;
  while exists (select 1 from public.agency_members where lower(username) = candidate) loop
    n := n + 1;
    candidate := left(base, 26) || n::text;
  end loop;
  return candidate;
end;
$$;

do $$
declare member record;
begin
  for member in select user_id, email from public.agency_members where username is null order by user_id loop
    update public.agency_members set username = public.generate_member_username(member.email) where user_id = member.user_id;
  end loop;
end;
$$;

alter table public.agency_members
  add constraint agency_members_username_format check (username ~ '^[a-z0-9][a-z0-9._-]{2,29}$');
create unique index agency_members_username_key on public.agency_members (lower(username));

create function public.assign_member_username() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.username is null then new.username := public.generate_member_username(new.email); end if;
  return new;
end;
$$;
create trigger agency_members_username before insert on public.agency_members
  for each row execute function public.assign_member_username();

create function public.set_member_username(p_actor uuid, p_username text) returns text
language plpgsql security definer set search_path = public as $$
declare cleaned text := lower(btrim(coalesce(p_username, '')));
begin
  if not exists (select 1 from public.agency_members where user_id = p_actor and active) then
    raise exception 'An active agency membership is required.' using errcode = '42501';
  end if;
  if cleaned !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
    raise exception 'Use 3-30 letters, numbers, dots, dashes or underscores.' using errcode = '22023';
  end if;
  begin
    update public.agency_members set username = cleaned where user_id = p_actor;
  exception when unique_violation then
    raise exception 'That username is taken.' using errcode = '23505';
  end;
  insert into public.agency_audit (actor_id, target_id, action) values (p_actor, p_actor, 'username_updated');
  return cleaned;
end;
$$;
revoke all on function public.set_member_username(uuid, text) from public, anon, authenticated;
grant execute on function public.set_member_username(uuid, text) to service_role;
revoke all on function public.generate_member_username(text), public.assign_member_username() from public, anon, authenticated;

create function public.session_is_agency_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.agency_members where user_id = auth.uid() and active and role in ('owner', 'admin'));
$$;
revoke all on function public.session_is_agency_admin() from public, anon;
grant execute on function public.session_is_agency_admin() to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
