begin;

alter table public.agency_members add column is_test_account boolean not null default false;

create function public.set_team_test_account(p_actor uuid, p_target uuid, p_version integer, p_is_test boolean)
returns void language plpgsql security definer set search_path=public as $$
declare target agency_members;
begin
  perform pg_advisory_xact_lock(hashtext('agency-membership'));
  if not exists (
    select 1 from agency_members m join auth.users u on u.id=m.user_id
    where m.user_id=p_actor and m.role='owner' and m.active and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<=now())
  ) then raise exception 'Only an active owner can mark test accounts.' using errcode='42501'; end if;
  select * into target from agency_members where user_id=p_target for update;
  if not found then raise exception 'This member is unavailable.' using errcode='P0002'; end if;
  if target.role='owner' or p_target=p_actor then
    raise exception 'An owner cannot be marked as a test account.' using errcode='42501';
  end if;
  if p_version is null or target.access_version<>p_version then
    raise exception 'This member changed. Reload Team before saving.' using errcode='PT409';
  end if;
  if p_is_test is null then raise exception 'Choose whether this is a test account.' using errcode='22023'; end if;
  if target.is_test_account is distinct from p_is_test then
    update agency_members set is_test_account=p_is_test,access_version=access_version+1,updated_at=now()
      where user_id=p_target;
    insert into agency_audit(actor_id,target_id,action,details)
      values(p_actor,p_target,'team_test_account_label_changed',jsonb_build_object('is_test_account',p_is_test));
  end if;
end;
$$;

revoke all on function public.set_team_test_account(uuid,uuid,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.set_team_test_account(uuid,uuid,integer,boolean) to service_role;
notify pgrst,'reload schema';
commit;
