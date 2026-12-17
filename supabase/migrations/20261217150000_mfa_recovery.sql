begin;

create table public.mfa_recovery_codes (
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  primary key (user_id, code_hash)
);
alter table public.mfa_recovery_codes enable row level security;
revoke all on public.mfa_recovery_codes from public, anon, authenticated;
grant all on public.mfa_recovery_codes to service_role;

create function public.replace_mfa_recovery_codes(p_actor uuid, p_hashes text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.agency_members where user_id = p_actor and active) then
    raise exception 'An active agency membership is required.' using errcode = '42501';
  end if;
  delete from public.mfa_recovery_codes where user_id = p_actor;
  insert into public.mfa_recovery_codes (user_id, code_hash) select p_actor, unnest(p_hashes);
  insert into public.agency_audit (actor_id, target_id, action) values (p_actor, p_actor, 'mfa_recovery_codes_created');
end;
$$;

create function public.mfa_recovery_remaining(p_actor uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.mfa_recovery_codes where user_id = p_actor and used_at is null;
$$;

create function public.consume_mfa_recovery_code(p_actor uuid, p_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
declare used integer;
begin
  update public.mfa_recovery_codes set used_at = now() where user_id = p_actor and code_hash = p_hash and used_at is null;
  get diagnostics used = row_count;
  if used = 1 then
    insert into public.agency_audit (actor_id, target_id, action) values (p_actor, p_actor, 'mfa_recovery_code_used');
  end if;
  return used = 1;
end;
$$;

create function public.clear_mfa_recovery_codes(p_actor uuid, p_target uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_actor is null or p_target is null then
    raise exception 'An actor and target are required.' using errcode = '42501';
  end if;
  delete from public.mfa_recovery_codes where user_id = p_target;
  insert into public.agency_audit (actor_id, target_id, action) values (p_actor, p_target, p_action);
end;
$$;

revoke all on function public.replace_mfa_recovery_codes(uuid, text[]), public.mfa_recovery_remaining(uuid),
  public.consume_mfa_recovery_code(uuid, text), public.clear_mfa_recovery_codes(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.replace_mfa_recovery_codes(uuid, text[]), public.mfa_recovery_remaining(uuid),
  public.consume_mfa_recovery_code(uuid, text), public.clear_mfa_recovery_codes(uuid, uuid, text) to service_role;
notify pgrst, 'reload schema';
commit;
