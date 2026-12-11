begin;

-- Claiming is the only way a non-admin member takes ownership. It succeeds only
-- while the record has no producer, so two people cannot both claim it, and it is
-- audited like every other assignment change.
create function public.claim_agency_record(p_actor uuid,p_type text,p_record uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from agency_members where user_id=p_actor and active) then
    raise exception 'Active agent required' using errcode='42501';
  end if;
  if p_type='client' then
    update clients set agent_user_id=p_actor where id=p_record and agent_user_id is null;
  elsif p_type='lead' then
    update leads set agent_user_id=p_actor where id=p_record and agent_user_id is null and archived_at is null;
  else raise exception 'Invalid record type' using errcode='22023'; end if;
  if not found then raise exception 'This record is already assigned or unavailable.' using errcode='23505'; end if;
  insert into agency_audit(actor_id,target_id,action,details)
    values(p_actor,p_record,'record_claimed',jsonb_build_object('user_id',p_actor,'record_type',p_type));
end;
$$;

revoke all on function public.claim_agency_record(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.claim_agency_record(uuid,text,uuid) to service_role;
notify pgrst,'reload schema';
commit;
