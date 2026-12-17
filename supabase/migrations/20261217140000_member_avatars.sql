begin;

alter table public.agency_members add column avatar_kind text, add column avatar_value text;
alter table public.agency_members add constraint agency_members_avatar_check check (
  (avatar_kind is null and avatar_value is null)
  or (avatar_kind = 'preset' and avatar_value ~ '^preset-([1-9]|1[0-9]|2[0-4])$')
  or (avatar_kind = 'upload' and length(avatar_value) <= 70000 and avatar_value ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'));

create function public.read_member_avatar(p_actor uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('kind', avatar_kind, 'value', avatar_value) from public.agency_members where user_id = p_actor and active;
$$;

create function public.set_member_avatar(p_actor uuid, p_kind text, p_value text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.agency_members where user_id = p_actor and active) then
    raise exception 'An active agency membership is required.' using errcode = '42501';
  end if;
  begin
    update public.agency_members set avatar_kind = p_kind, avatar_value = p_value where user_id = p_actor;
  exception when check_violation then
    raise exception 'Choose an avatar or upload a smaller JPEG image.' using errcode = '22023';
  end;
  insert into public.agency_audit (actor_id, target_id, action) values (p_actor, p_actor, 'avatar_updated');
end;
$$;

revoke all on function public.read_member_avatar(uuid), public.set_member_avatar(uuid, text, text) from public, anon, authenticated;
grant execute on function public.read_member_avatar(uuid), public.set_member_avatar(uuid, text, text) to service_role;
notify pgrst, 'reload schema';
commit;
