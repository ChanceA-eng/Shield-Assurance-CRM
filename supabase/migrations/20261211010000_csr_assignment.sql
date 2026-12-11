begin;

alter table public.clients add column csr_user_id uuid references public.agency_members(user_id);
alter table public.leads add column csr_user_id uuid references public.agency_members(user_id);
create index clients_agent_user_id_idx on public.clients(agent_user_id);
create index clients_csr_user_id_idx on public.clients(csr_user_id);
create index leads_agent_user_id_idx on public.leads(agent_user_id);
create index leads_csr_user_id_idx on public.leads(csr_user_id);

create function public.assign_agency_csr(p_actor uuid,p_type text,p_record uuid,p_user uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from agency_members where user_id=p_actor and active and role in ('owner','admin')) then
    raise exception 'Administrator required' using errcode='42501';
  end if;
  if p_user is not null and not exists(select 1 from agency_members where user_id=p_user and active) then
    raise exception 'Active agent required' using errcode='22023';
  end if;
  if p_type='client' then update clients set csr_user_id=p_user where id=p_record;
  elsif p_type='lead' then update leads set csr_user_id=p_user where id=p_record;
  else raise exception 'Invalid record type' using errcode='22023'; end if;
  if not found then raise exception 'Record not found' using errcode='P0002'; end if;
  insert into agency_audit(actor_id,target_id,action,details)
    values(p_actor,p_record,'csr_assigned',jsonb_build_object('user_id',p_user,'record_type',p_type));
end;
$$;

revoke all on function public.assign_agency_csr(uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assign_agency_csr(uuid,text,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
