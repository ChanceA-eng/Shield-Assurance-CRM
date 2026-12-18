begin;

create table public.calendar_unavailability (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.agency_members(user_id) on delete cascade,
  start_local timestamp without time zone not null,
  end_local timestamp without time zone not null,
  time_zone text not null,
  weekly boolean not null default false,
  repeat_until date,
  created_at timestamptz not null default now(),
  check (end_local > start_local and end_local <= start_local + interval '7 days'),
  check ((weekly and (repeat_until is null or repeat_until >= start_local::date))
    or (not weekly and repeat_until is null))
);
alter table public.calendar_unavailability enable row level security;
revoke all on public.calendar_unavailability from public,anon,authenticated;
grant all on public.calendar_unavailability to service_role;

create function public.calendar_unavailable_intervals(p_owner uuid,p_from timestamptz,p_to timestamptz)
returns table(block_id uuid,user_id uuid,starts_at timestamptz,ends_at timestamptz)
language sql stable security definer set search_path=public as $$
  select b.id,b.user_id,normalized.starts_at,normalized.ends_at
  from calendar_unavailability b
  cross join lateral generate_series(
    case when b.weekly then greatest(0, floor(((p_from at time zone b.time_zone)::date-b.end_local::date)::numeric/7)::integer) else 0 end,
    case when b.weekly then greatest(-1, floor(((p_to at time zone b.time_zone)::date-b.start_local::date)::numeric/7)::integer) else 0 end
  ) occurrence(n)
  cross join lateral (select b.start_local + make_interval(days => occurrence.n * 7) as local_start,
    b.end_local + make_interval(days => occurrence.n * 7) as local_end) local
  cross join lateral (select local.local_start at time zone b.time_zone as utc_start,
    local.local_end at time zone b.time_zone as utc_end) converted
  cross join lateral (select case when (converted.utc_start at time zone b.time_zone)<>local.local_start
      or (converted.utc_end at time zone b.time_zone)<>local.local_end then interval '1 hour' else interval '0' end as gap) adjustment
  cross join lateral (select least(converted.utc_start,converted.utc_end)-adjustment.gap as starts_at,
    greatest(converted.utc_start,converted.utc_end)+adjustment.gap as ends_at) normalized
  where (p_owner is null or b.user_id=p_owner)
    and (not b.weekly or b.repeat_until is null or (b.start_local::date + occurrence.n * 7)<=b.repeat_until)
    and tstzrange(normalized.starts_at,normalized.ends_at,'[)') && tstzrange(p_from,p_to,'[)')
$$;

create function public.calendar_team_unavailability(p_actor uuid,p_from timestamptz,p_to timestamptz)
returns table(block_id uuid,user_id uuid,starts_at timestamptz,ends_at timestamptz)
language plpgsql stable security definer set search_path=public as $$
begin
  if not shared_calendar_member(p_actor) then raise exception 'Active agency membership is required.' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '62 days' then
    raise exception 'Choose a calendar range of at most 62 days.' using errcode='22023';
  end if;
  return query select * from calendar_unavailable_intervals(null,p_from,p_to);
end $$;

create function public.save_calendar_unavailability(p_actor uuid,p_start timestamp,p_end timestamp,p_zone text,p_weekly boolean,p_until date)
returns public.calendar_unavailability
language plpgsql security definer set search_path=public as $$
declare saved calendar_unavailability;
begin
  perform pg_advisory_xact_lock(hashtext('agency-membership'));
  if not shared_calendar_member(p_actor) then raise exception 'Active agency membership is required.' using errcode='42501'; end if;
  if p_start is null or p_end is null or p_end<=p_start or p_end>p_start+interval '7 days'
    or p_weekly is null or p_zone is null or p_zone not in ('America/Phoenix','America/Los_Angeles','America/Denver','America/Chicago','America/New_York','America/Anchorage','Pacific/Honolulu')
    or (p_weekly and p_until is not null and p_until<p_start::date)
    or (not p_weekly and p_until is not null)
    or ((p_start at time zone p_zone) at time zone p_zone)<>p_start
    or ((p_end at time zone p_zone) at time zone p_zone)<>p_end then
    raise exception 'Choose valid unavailable dates, times and time zone.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('calendar-owner:'||p_actor::text,0));
  insert into calendar_unavailability(user_id,start_local,end_local,time_zone,weekly,repeat_until)
    values(p_actor,p_start,p_end,p_zone,p_weekly,p_until) returning * into saved;
  return saved;
end $$;

create function public.delete_calendar_unavailability(p_actor uuid,p_id uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform pg_advisory_xact_lock(hashtext('agency-membership'));
  if not shared_calendar_member(p_actor) then raise exception 'Active agency membership is required.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('calendar-owner:'||p_actor::text,0));
  delete from calendar_unavailability where id=p_id and user_id=p_actor;
  if not found then raise exception 'Unavailable period not found.' using errcode='P0002'; end if;
end $$;

do $migration$
declare original text; modified text;
  anchor text:='  if saved.status=''scheduled'' and not saved.all_day and exists(select 1 from events e';
  guard text:=$guard$
  if saved.status='scheduled' and (p_create or row(saved.event_date,saved.event_time,saved.all_day,saved.duration_minutes,saved.status)
    is distinct from row(original.event_date,original.event_time,original.all_day,original.duration_minutes,original.status))
    and exists(select 1 from calendar_unavailable_intervals(owner_id,
      case when saved.all_day then saved.event_date::timestamp at time zone saved.time_zone else due end,
      case when saved.all_day then (saved.event_date+1)::timestamp at time zone saved.time_zone else due+make_interval(mins=>saved.duration_minutes) end)) then
    raise exception 'This agent is unavailable at that time. Choose another appointment time.' using errcode='PT409';
  end if;
$guard$;
begin
  select pg_get_functiondef('public.save_calendar_event(uuid,jsonb,boolean,text,uuid)'::regprocedure) into original;
  if position(anchor in original)=0 then raise exception 'Calendar save contract changed; cannot add availability guard.'; end if;
  modified:=replace(original,anchor,guard||anchor);
  execute modified;
end
$migration$;

revoke all on function public.calendar_unavailable_intervals(uuid,timestamptz,timestamptz),
  public.calendar_team_unavailability(uuid,timestamptz,timestamptz),
  public.save_calendar_unavailability(uuid,timestamp,timestamp,text,boolean,date),
  public.delete_calendar_unavailability(uuid,uuid) from public,anon,authenticated;
grant execute on function public.calendar_team_unavailability(uuid,timestamptz,timestamptz),
  public.save_calendar_unavailability(uuid,timestamp,timestamp,text,boolean,date),
  public.delete_calendar_unavailability(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
