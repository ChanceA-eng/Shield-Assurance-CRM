begin;

insert into public.team_permission_catalog(permission,scopes)
  values('leads.open_assign','{agency}') on conflict (permission) do nothing;

update public.team_profile_presets
  set grants=grants || jsonb_build_object('leads.view',coalesce(grants->>'leads.view','assigned'),'leads.open_assign','agency'),
    version=version+1,updated_at=now()
  where lower(btrim(name)) in ('producer','csr','account service');
update public.team_role_bundles
  set grants=grants || jsonb_build_object('leads.view',coalesce(grants->>'leads.view','assigned'),'leads.open_assign','agency'),
    version=version+1,updated_at=now()
  where id in ('producer','account-service');
update public.agency_members
  set direct_grants=direct_grants || jsonb_build_object('leads.view',coalesce(direct_grants->>'leads.view','assigned'),'leads.open_assign','agency'),
    access_version=access_version+1,updated_at=now()
  where active and direct_grants is not null
    and lower(btrim(role_title)) in ('producer','csr','account service','insurance sales agent');
update public.agency_members set access_version=access_version+1,updated_at=now()
  where active and direct_grants is null and team_role_id in ('producer','account-service');

alter table public.leads add column open_assignment_revision integer not null default 1;
create function public.guard_open_lead_assignment() returns trigger
language plpgsql set search_path=public as $$
begin
  if new.agent_user_id is distinct from old.agent_user_id or new.csr_user_id is distinct from old.csr_user_id then
    if old.archived_at is not null or new.archived_at is not null
      or old.status is null or new.status is null
      or old.status not in ('new','contacted','quoted') or new.status not in ('new','contacted','quoted') then
      raise exception 'Closed or archived leads cannot be reassigned.' using errcode='23514';
    end if;
  end if;
  if new.agent_user_id is distinct from old.agent_user_id or new.csr_user_id is distinct from old.csr_user_id
    or new.status is distinct from old.status or new.archived_at is distinct from old.archived_at then
    new.open_assignment_revision := old.open_assignment_revision+1;
  end if;
  return new;
end;
$$;
create trigger open_lead_assignment_guard before update of agent_user_id,csr_user_id,status,archived_at on public.leads
  for each row execute function public.guard_open_lead_assignment();

create function public.open_lead_collaboration(p_actor uuid,p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb;
begin
  if not public.team_has_permission(p_actor,'leads.view','assigned')
    or not (public.team_has_permission(p_actor,'leads.open_assign','agency')
      or public.team_has_permission(p_actor,'leads.assign','agency')) then
    raise exception 'Open lead assignment permission is required.' using errcode='42501';
  end if;
  select jsonb_build_object(
    'lead',jsonb_build_object('id',l.id,'full_name',l.full_name,'status',l.status,
      'agent_user_id',l.agent_user_id,'revision',l.open_assignment_revision),
    'members',coalesce((select jsonb_agg(jsonb_build_object('user_id',m.user_id,'email',m.email,'team_name',m.team_name)
      order by coalesce(nullif(m.team_name,''),m.email))
      from public.agency_members m where m.active and public.team_has_permission(m.user_id,'leads.view','assigned')), '[]'::jsonb),
    'notes',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'content',n.content,'note_type',n.note_type,
      'author_name',n.author_name,'created_at',n.created_at) order by n.created_at desc,n.id)
      from public.interactions n where n.lead_id=l.id and n.archived_at is null), '[]'::jsonb),
    'appointments',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'subject',e.subject,'event_date',e.event_date,
      'event_time',e.event_time,'status',e.status) order by e.event_date desc,e.event_time desc,e.id)
      from public.events e where e.related_type='lead' and e.related_id=l.id), '[]'::jsonb)
  ) into result from public.leads l
    where l.id=p_lead and l.archived_at is null and l.status in ('new','contacted','quoted');
  if result is null then raise exception 'This lead is closed or unavailable.' using errcode='P0002'; end if;
  return result;
end;
$$;

create function public.assign_open_lead(p_actor uuid,p_lead uuid,p_user uuid,p_revision integer)
returns integer language plpgsql security definer set search_path=public as $$
declare item public.leads%rowtype;
begin
  if not public.team_has_permission(p_actor,'leads.view','assigned')
    or not (public.team_has_permission(p_actor,'leads.open_assign','agency')
      or public.team_has_permission(p_actor,'leads.assign','agency')) then
    raise exception 'Open lead assignment permission is required.' using errcode='42501';
  end if;
  if p_user is null or not public.team_has_permission(p_user,'leads.view','assigned') then
    raise exception 'Choose an active agent with lead access.' using errcode='22023';
  end if;
  select * into item from public.leads where id=p_lead for update;
  if not found or item.archived_at is not null or item.status is null or item.status not in ('new','contacted','quoted') then
    raise exception 'This lead is closed or unavailable.' using errcode='P0002';
  end if;
  if p_revision is null or item.open_assignment_revision<>p_revision then
    raise exception 'This lead assignment changed. Refresh and retry.' using errcode='40001';
  end if;
  if item.agent_user_id is not distinct from p_user then return item.open_assignment_revision; end if;
  update public.leads set agent_user_id=p_user where id=p_lead returning open_assignment_revision into p_revision;
  insert into public.agency_audit(actor_id,target_id,action,details)
    values(p_actor,p_lead,'agent_assigned',jsonb_build_object('record_type','lead','previous_user_id',item.agent_user_id,
      'user_id',p_user,'assignment_revision',p_revision));
  return p_revision;
end;
$$;
revoke all on function public.open_lead_collaboration(uuid,uuid) from public,anon,authenticated;
grant execute on function public.open_lead_collaboration(uuid,uuid) to service_role;
revoke all on function public.assign_open_lead(uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.assign_open_lead(uuid,uuid,uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
