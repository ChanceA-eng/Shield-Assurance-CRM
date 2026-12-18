begin;

create or replace function public.dashboard_unread_radar(p_actor uuid, p_agent uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare result jsonb;
begin
  if not exists(select 1 from public.agency_members m join auth.users u on u.id=m.user_id
    where m.user_id=p_actor and m.active and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<=now()))
    or not public.team_has_permission(p_actor,'messages.view','assigned') then
    raise exception 'Conversation access is required.' using errcode='42501';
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

  with messages as (
    select c.conversation_key,c.sent_at,c.id,c.body,c.subject,c.channel,c.direction,c.read_at,
      coalesce(a.full_name,l.full_name,'Unknown sender') as name
    from public.canonical_communications c
    left join public.clients a on a.id=c.canonical_account_id
    left join public.leads l on l.id=c.canonical_lead_id and c.canonical_account_id is null
    where c.channel in ('email','sms') and c.direction in ('inbound','outbound')
      and (
        (a.id is not null and (a.agent_user_id=p_agent or a.csr_user_id=p_agent)
          and public.team_conversation_allowed(p_actor,'client',a.id))
        or (l.id is not null and l.account_id is null and (l.agent_user_id=p_agent or l.csr_user_id=p_agent)
          and public.team_conversation_allowed(p_actor,'lead',l.id))
      )
  ), summary as (
    select conversation_key,
      bool_or(direction='inbound' and read_at is null) as unread,
      bool_or(direction='inbound') as has_inbound,
      bool_or(direction='inbound' and sent_at is null) as unknown_inbound_time,
      bool_or(direction='outbound' and sent_at is null) as unknown_outbound_time,
      max(sent_at) filter(where direction='inbound') as latest_inbound,
      max(sent_at) filter(where direction='outbound') as latest_outbound
    from messages group by conversation_key
  ), states as (
    select *,case
      when not has_inbound then null
      when unknown_inbound_time then 'uncertain'
      when latest_inbound>=now()-interval '24 hours' then null
      when unknown_outbound_time or latest_outbound>=latest_inbound then 'uncertain'
      else 'waiting'
    end as reply_status
    from summary
  ), latest_inbound as (
    select distinct on (conversation_key) conversation_key,name,sent_at,body,subject,channel
    from messages where direction='inbound'
    order by conversation_key,sent_at desc nulls last,id desc
  ), latest_unread as (
    select distinct on (conversation_key) conversation_key,name,sent_at,body,subject,channel
    from messages where direction='inbound' and read_at is null
    order by conversation_key,sent_at desc nulls last,id desc
  ), conversations as (
    select s.conversation_key,s.unread,s.reply_status,
      case when s.reply_status is not null then i.name else u.name end as name,
      case when s.reply_status is not null then i.sent_at else u.sent_at end as sent_at,
      left(coalesce(case when s.reply_status is not null then i.body else u.body end,''),4000) as snippet,
      left(coalesce(case when s.reply_status is not null then i.subject else u.subject end,''),240) as subject,
      case when s.reply_status is not null then i.channel else u.channel end as channel,
      case s.reply_status when 'waiting' then 0 when 'uncertain' then 1 else 2 end as priority
    from states s
    left join latest_inbound i on i.conversation_key=s.conversation_key
    left join latest_unread u on u.conversation_key=s.conversation_key
    where s.unread or s.reply_status is not null
  ), preview as (
    select * from conversations order by priority,sent_at desc nulls last,conversation_key limit 5
  )
  select jsonb_build_object(
    'unread', (select count(*) from states where unread),
    'waiting', (select count(*) from states where reply_status='waiting'),
    'uncertain', (select count(*) from states where reply_status='uncertain'),
    'previews', coalesce((select jsonb_agg(to_jsonb(preview)-'priority'
      order by priority,sent_at desc nulls last,conversation_key) from preview),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;

notify pgrst,'reload schema';
commit;
