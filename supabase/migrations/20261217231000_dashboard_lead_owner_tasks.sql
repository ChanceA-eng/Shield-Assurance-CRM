begin;

create or replace function public.dashboard_personal_tasks(p_actor uuid, p_agent uuid)
returns setof public.tasks language plpgsql stable security definer set search_path=public as $$
declare aliases text[];
begin
  if not exists(select 1 from public.agency_members where user_id=p_actor and active)
    or not public.team_has_permission(p_actor,'tasks.view','self') then
    raise exception 'Task access is required.' using errcode='42501';
  end if;
  if p_agent is null or not exists(select 1 from public.agency_members where user_id=p_agent and active) then
    raise exception 'Choose an active agent.' using errcode='22023';
  end if;
  if p_actor<>p_agent and not (
    exists(select 1 from public.agency_members where user_id=p_actor and active and role in ('owner','admin'))
    and public.team_has_permission(p_actor,'team.manage','agency')
  ) then
    raise exception 'Administrator access is required.' using errcode='42501';
  end if;
  select coalesce(array_agg(distinct value),'{}'::text[]) into aliases
  from public.agency_members target
  cross join lateral unnest(array[lower(btrim(target.email)),lower(btrim(target.team_name))]) names(value)
  where target.user_id=p_agent and nullif(value,'') is not null
    and 1=(select count(*) from public.agency_members candidate
      where value in (lower(btrim(candidate.email)),lower(btrim(candidate.team_name))));

  if public.team_has_permission(p_actor,'tasks.view','agency') then
    return query select t.* from public.active_workspace_tasks t
      where lower(btrim(t.assignee))=any(aliases)
        or (t.status='open' and nullif(btrim(t.assignee),'') is null and t.related_type='lead'
          and exists(select 1 from public.leads l where l.id=t.related_id and l.agent_user_id=p_agent));
  elsif public.team_has_permission(p_actor,'tasks.view','assigned') then
    return query select t.* from public.team_assigned_workspace_tasks(p_actor,false) t
      where lower(btrim(t.assignee))=any(aliases)
        or (t.status='open' and nullif(btrim(t.assignee),'') is null and t.related_type='lead'
          and exists(select 1 from public.leads l where l.id=t.related_id and l.agent_user_id=p_agent));
  else
    return query select t.* from public.team_self_workspace_tasks(p_actor) t
      where lower(btrim(t.assignee))=any(aliases)
        or (t.status='open' and nullif(btrim(t.assignee),'') is null and t.related_type='lead'
          and exists(select 1 from public.leads l where l.id=t.related_id and l.agent_user_id=p_agent));
  end if;
end;
$$;

notify pgrst,'reload schema';
commit;
