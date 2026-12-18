begin;

create function public.task_is_personal_assignee(p_actor uuid, p_assignee text)
returns boolean language sql stable security definer set search_path=public as $$
  select nullif(btrim(p_assignee),'') is not null
    and exists(select 1 from public.agency_members m
      where m.user_id=p_actor and m.active and lower(btrim(m.email))=lower(btrim(p_assignee)))
    and 1=(select count(*) from public.agency_members m
      where lower(btrim(p_assignee)) in (lower(btrim(m.email)),lower(btrim(m.team_name))));
$$;
revoke all on function public.task_is_personal_assignee(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.task_is_personal_assignee(uuid,text) to service_role;

create or replace function public.team_self_workspace_tasks(p_actor uuid)
returns setof public.tasks language plpgsql stable security definer set search_path=public as $$
begin
  if not public.team_has_permission(p_actor,'tasks.view','self') then
    raise exception 'Personal task access is required.' using errcode='42501';
  end if;
  return query select t.* from public.tasks t
    where (((t.created_by_user_id=p_actor or public.task_is_personal_assignee(p_actor,t.assignee))
        and t.related_id is null and t.account_id is null)
      or (t.action_category='policy_checkin' and public.can_work_policy_checkin(p_actor,t.id,'tasks.view')))
      and not exists (select 1 from public.leads l
        where t.related_type='lead' and l.id=t.related_id and l.archived_at is not null);
end;
$$;

create or replace function public.team_assigned_workspace_tasks(p_actor uuid,p_include_archived boolean default false)
returns setof public.tasks language plpgsql stable security definer set search_path=public as $$
begin
  if not public.team_has_permission(p_actor,'tasks.view','assigned') then
    raise exception 'Assigned task access is required.' using errcode='42501';
  end if;
  return query select t.* from public.tasks t
    where (p_include_archived or not exists(select 1 from public.leads archived
      where t.related_type='lead' and archived.id=t.related_id and archived.archived_at is not null))
      and (((t.created_by_user_id=p_actor or public.task_is_personal_assignee(p_actor,t.assignee))
          and t.related_id is null and t.account_id is null)
        or exists(select 1 from public.clients c where c.id=t.account_id and c.agent_user_id=p_actor)
        or (t.related_type='client' and exists(
          select 1 from public.clients c where c.id=t.related_id and c.agent_user_id=p_actor))
        or (t.related_type='lead' and exists(
          select 1 from public.leads l where l.id=t.related_id and l.agent_user_id=p_actor)));
end;
$$;

notify pgrst,'reload schema';
commit;
