begin;

create function public.shared_calendar_member(p_actor uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from agency_members m join auth.users u on u.id=m.user_id
    where m.user_id=p_actor and m.active and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<=now()))
$$;

create table public.calendar_member_preferences (
  user_id uuid primary key references public.agency_members(user_id) on delete cascade,
  color text not null unique check(color ~ '^#[0-9a-f]{6}$')
);
alter table public.calendar_member_preferences enable row level security;
revoke all on public.calendar_member_preferences from public,anon,authenticated;
grant all on public.calendar_member_preferences to service_role;

create function public.calendar_team(p_actor uuid)
returns table(user_id uuid,name text,avatar_url text,color text,active boolean,avatar_kind text,avatar_value text)
language plpgsql security definer set search_path=public as $$
declare member_id uuid; candidate text; attempt integer;
  palette text[]:=array['#087ca1','#7c3aed','#db2777','#15803d','#b45309','#2563eb',
    '#be123c','#0f766e','#a21caf','#4d7c0f','#c2410c','#4338ca'];
begin
  if not shared_calendar_member(p_actor) then
    raise exception 'Active agency membership is required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('calendar-member-colors'));
  for member_id in select m.user_id from agency_members m
    where m.active or exists(select 1 from events e where e.user_id=m.user_id)
    order by m.created_at,m.user_id
  loop
    if exists(select 1 from calendar_member_preferences p where p.user_id=member_id) then continue; end if;
    select p.value into candidate from unnest(palette) with ordinality as p(value,position)
      where not exists(select 1 from calendar_member_preferences c where c.color=p.value)
      order by p.position limit 1;
    attempt:=0;
    while candidate is null loop
      candidate:='#'||substr(md5(member_id::text||':'||attempt::text),1,6);
      if exists(select 1 from calendar_member_preferences c where c.color=candidate) then candidate:=null; end if;
      attempt:=attempt+1;
    end loop;
    insert into calendar_member_preferences values(member_id,candidate);
  end loop;
  return query select m.user_id,
    coalesce(nullif(m.team_name,''),nullif(u.raw_user_meta_data->>'full_name',''),
      nullif(m.sender_profile->>'name',''),split_part(m.email,'@',1)),
    case when u.raw_user_meta_data->>'avatar_url' like 'https://%' then u.raw_user_meta_data->>'avatar_url' end,
    p.color,m.active,m.avatar_kind,m.avatar_value
    from agency_members m join auth.users u on u.id=m.user_id
    join calendar_member_preferences p on p.user_id=m.user_id
    where m.active or exists(select 1 from events e where e.user_id=m.user_id)
    order by m.active desc,m.created_at,m.user_id;
end $$;

create function public.set_calendar_color(p_actor uuid,p_color text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not shared_calendar_member(p_actor) then
    raise exception 'Active agency membership is required.' using errcode='42501';
  end if;
  if p_color is null or lower(p_color)!~'^#[0-9a-f]{6}$' then
    raise exception 'Choose a valid calendar color.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('calendar-member-colors'));
  if exists(select 1 from calendar_member_preferences where color=lower(p_color) and user_id<>p_actor) then
    raise exception 'Another agent uses that color. Choose a different color.' using errcode='PT409';
  end if;
  insert into calendar_member_preferences values(p_actor,lower(p_color))
    on conflict(user_id) do update set color=excluded.color;
end $$;

create or replace function public.team_calendar_allowed(p_actor uuid,p_owner uuid,p_type text,p_related uuid,p_client uuid,p_permission text)
returns boolean language sql stable security definer set search_path=public as $$
  select p_permission in ('calendar.view','calendar.edit') and shared_calendar_member(p_actor)
$$;

create or replace function public.team_calendar_events(p_actor uuid) returns setof public.events
language plpgsql stable security definer set search_path=public as $$
begin
  if not shared_calendar_member(p_actor) then
    raise exception 'Active agency membership is required.' using errcode='42501';
  end if;
  return query select e.* from events e;
end $$;

create or replace function public.assert_team_calendar_access(p_actor uuid,p_event uuid,p_permission text) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform pg_advisory_xact_lock(hashtext('agency-membership'));
  if not coalesce(shared_calendar_member(p_actor),false)
    or p_permission not in ('calendar.view','calendar.edit')
    or not exists(select 1 from events where id=p_event) then
    raise exception 'This appointment is unavailable.' using errcode='42501';
  end if;
end $$;

create or replace function public.save_calendar_event(p_id uuid,p_changes jsonb,p_create boolean,p_actor text,p_user uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare original events%rowtype; saved events%rowtype; linked_task uuid; account uuid;
  due timestamptz; agency_zone text; owner_id uuid; change_note text; relinking boolean;
begin
  perform pg_advisory_xact_lock(hashtext('agency-membership'));
  if not shared_calendar_member(p_user) then
    raise exception 'Active agency membership is required.' using errcode='42501';
  end if;
  if p_id is null or jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'A valid event is required.' using errcode='22023';
  end if;
  select user_id into owner_id from events where id=p_id;
  owner_id:=coalesce(owner_id,p_user);
  perform pg_advisory_xact_lock(hashtextextended('calendar-owner:'||owner_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into original from events where id=p_id for update;
  if not p_create and original.id is null then raise exception 'Event not found.' using errcode='P0002'; end if;
  if p_create and original.id is not null then raise exception 'This event already exists. Refresh before retrying.' using errcode='23505'; end if;
  if original.sync_lease_until>now() then raise exception 'Calendar is syncing. Retry shortly.' using errcode='PT409'; end if;
  if not p_create then
    change_note:=btrim(p_changes->>'change_note');
    if change_note is null or length(change_note) not between 1 and 2000 then
      raise exception 'Add a note explaining this appointment change.' using errcode='22023';
    end if;
    if not (p_changes ? 'expected_updated_at' and p_changes->>'expected_updated_at' is not null)
      and not (p_changes ? 'expected_revision' and p_changes->>'expected_revision' is not null) then
      raise exception 'Refresh the appointment before editing.' using errcode='PT409';
    end if;
  end if;
  if p_changes->>'expected_updated_at' is not null
    and original.updated_at is distinct from (p_changes->>'expected_updated_at')::timestamptz then
    raise exception 'This appointment changed. Refresh before retrying.' using errcode='PT409';
  end if;
  if p_changes->>'expected_revision' is not null and original.revision is distinct from (p_changes->>'expected_revision')::integer then
    raise exception 'This appointment changed. Refresh before retrying.' using errcode='PT409';
  end if;
  saved:=jsonb_populate_record(original,p_changes-'id'-'expected_updated_at'-'expected_revision'-'user_id'-'change_note');
  saved.id:=p_id; saved.user_id:=owner_id;
  saved.subject:=coalesce(nullif(trim(p_changes->>'subject'),''),nullif(trim(p_changes->>'title'),''),original.subject);
  saved.title:=saved.subject;
  saved.status:=coalesce(saved.status,'scheduled'); saved.all_day:=coalesce(saved.all_day,false);
  saved.meeting_type:=coalesce(saved.meeting_type,'phone'); saved.duration_minutes:=coalesce(saved.duration_minutes,30);
  saved.calendar_sync:=coalesce(saved.calendar_sync,false); saved.revision:=coalesce(original.revision,0);
  saved.created_at:=coalesce(original.created_at,now()); saved.updated_at:=now();
  select timezone into agency_zone from outreach_settings where id=1;
  saved.time_zone:=coalesce(original.time_zone,agency_zone);
  if saved.time_zone is null then raise exception 'Agency time zone is not configured.' using errcode='P0002'; end if;
  if saved.subject is null or length(saved.subject)>240 or saved.event_date is null or saved.status not in ('scheduled','completed','cancelled')
    or saved.meeting_type not in ('phone','in_person','google_meet','zoom') or saved.duration_minutes not between 15 and 120
    or length(coalesce(saved.location,''))>1000 then raise exception 'Enter valid appointment details.' using errcode='22023'; end if;
  if original.status='cancelled' and saved.status<>'cancelled' then
    raise exception 'Cancelled appointments remain in history. Create a new appointment.' using errcode='PT409';
  end if;
  saved.related_type:=nullif(saved.related_type,'');
  if (saved.related_type is null)<>(saved.related_id is null) then
    raise exception 'Choose a related record type and record.' using errcode='22023';
  end if;
  relinking:=p_create or row(saved.related_type,saved.related_id,saved.client_id)
    is distinct from row(original.related_type,original.related_id,original.client_id);
  account:=saved.client_id;
  if relinking then
    if saved.related_type='client' then
      perform 1 from clients where id=saved.related_id and (team_has_permission(p_user,'accounts.view','agency')
        or (team_has_permission(p_user,'accounts.view','assigned') and (agent_user_id=p_user or csr_user_id=p_user)));
      if not found then raise exception 'Account not found or unavailable.' using errcode='42501'; end if;
      account:=saved.related_id;
    elsif saved.related_type='lead' then
      select account_id into account from leads where id=saved.related_id and archived_at is null
        and (team_has_permission(p_user,'leads.view','agency')
          or (team_has_permission(p_user,'leads.view','assigned') and (agent_user_id=p_user or csr_user_id=p_user)));
      if not found then raise exception 'Lead not found or unavailable.' using errcode='42501'; end if;
    elsif saved.related_type is not null then
      raise exception 'Link appointments to a lead or account.' using errcode='22023';
    end if;
    if account is not null then
      perform 1 from clients where id=account and (team_has_permission(p_user,'accounts.view','agency')
        or (team_has_permission(p_user,'accounts.view','assigned') and (agent_user_id=p_user or csr_user_id=p_user)));
      if not found then raise exception 'Account not found or unavailable.' using errcode='42501'; end if;
    end if;
  end if;
  saved.client_id:=account;
  if saved.all_day then saved.event_time:=null; end if;
  if saved.all_day and (saved.meeting_type in ('google_meet','zoom') or saved.calendar_sync) then
    raise exception 'Calendar syncing requires a timed appointment.' using errcode='22023';
  end if;
  if not saved.all_day and coalesce(saved.event_time,'')!~'^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then
    raise exception 'Choose a valid appointment time.' using errcode='22023';
  end if;
  due:=(saved.event_date+coalesce(saved.event_time,'09:00')::time) at time zone saved.time_zone;
  if saved.status='scheduled' and not saved.all_day and exists(select 1 from events e
    where e.user_id=owner_id and e.id<>p_id and e.status='scheduled' and not e.all_day
      and tstzrange((e.event_date+e.event_time::time) at time zone e.time_zone,
        ((e.event_date+e.event_time::time) at time zone e.time_zone)+make_interval(mins=>e.duration_minutes),'[)')
        && tstzrange(due,due+make_interval(mins=>saved.duration_minutes),'[)')) then
    raise exception 'This time conflicts with another appointment. Choose another time.' using errcode='PT409';
  end if;
  if p_create then
    insert into events(id,user_id,client_id,subject,title,description,event_date,event_time,all_day,status,related_type,related_id,
      meeting_type,duration_minutes,location,calendar_sync,time_zone,created_at,updated_at)
    values(p_id,owner_id,saved.client_id,saved.subject,saved.title,saved.description,saved.event_date,saved.event_time,saved.all_day,saved.status,saved.related_type,saved.related_id,
      saved.meeting_type,saved.duration_minutes,saved.location,saved.calendar_sync,saved.time_zone,saved.created_at,saved.updated_at);
  else
    update events set client_id=saved.client_id,subject=saved.subject,title=saved.title,description=saved.description,
      event_date=saved.event_date,event_time=saved.event_time,all_day=saved.all_day,status=saved.status,related_type=saved.related_type,related_id=saved.related_id,
      meeting_type=saved.meeting_type,duration_minutes=saved.duration_minutes,location=saved.location,calendar_sync=saved.calendar_sync,time_zone=saved.time_zone,
      updated_at=saved.updated_at where id=p_id;
  end if;
  select id into linked_task from tasks where event_id=p_id or (related_type='event' and related_id=p_id) order by created_at,id limit 1 for update;
  if linked_task is null then
    insert into tasks(subject,description,due_date,status,priority,related_type,related_id,event_id,account_id,created_by)
    values(saved.subject,saved.description,due,case saved.status when 'completed' then 'completed' when 'cancelled' then 'cancelled' else 'open' end,
      'medium','event',p_id,p_id,account,p_actor) returning id into linked_task;
  else
    update tasks set subject=saved.subject,description=saved.description,due_date=due,
      status=case saved.status when 'completed' then 'completed' when 'cancelled' then 'cancelled' else 'open' end,
      event_id=p_id,account_id=account,updated_by=p_actor where id=linked_task;
  end if;
  if saved.status='cancelled' then
    update tasks set status='cancelled',updated_by=p_actor
      where (event_id=p_id or (related_type='event' and related_id=p_id)) and status<>'cancelled';
  end if;
  update events set task_id=linked_task where id=p_id returning * into saved;
  insert into agency_audit(actor_id,target_id,action,details) values(p_user,p_id,
    case when p_create then 'appointment_created' when saved.status='cancelled' then 'appointment_cancelled' else 'appointment_edited' end,
    jsonb_build_object('actor_name',p_actor,'note',change_note,'owner_id',owner_id,'revision',saved.revision));
  if p_create then
    insert into notifications(client_id,type,message,href,read)
      values(account,'appointment','Appointment scheduled: '||saved.subject,'/scheduler?event='||p_id::text,false);
  end if;
  return to_jsonb(saved)-'sync_lock'-'sync_lease_until';
end $$;

create function public.calendar_change_history(p_actor uuid,p_event uuid)
returns table(id bigint,actor_name text,note text,action text,created_at timestamptz)
language plpgsql stable security definer set search_path=public as $$
begin
  if not shared_calendar_member(p_actor) then
    raise exception 'Active agency membership is required.' using errcode='42501';
  end if;
  return query select a.id,coalesce(a.details->>'actor_name','Agency member'),a.details->>'note',a.action,a.created_at
    from agency_audit a where a.target_id=p_event and a.action in ('appointment_edited','appointment_cancelled')
    order by a.id desc limit 50;
end $$;

revoke all on function public.shared_calendar_member(uuid),public.calendar_team(uuid),
  public.set_calendar_color(uuid,text),public.calendar_change_history(uuid,uuid) from public,anon,authenticated;
grant execute on function public.shared_calendar_member(uuid),public.calendar_team(uuid),
  public.set_calendar_color(uuid,text),public.calendar_change_history(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
