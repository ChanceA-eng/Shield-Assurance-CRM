begin;

create table public.private_gmail_send_attempts (
  request_id uuid primary key,
  user_id uuid not null references public.agency_members(user_id),
  connection_id uuid not null references public.gmail_connections(id),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  rfc_message_id text not null unique,
  status text not null default 'sending' check (status in ('sending','acceptance_unknown','sent')),
  provider_message_id text,
  provider_thread_id text,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create index private_gmail_send_attempts_mailbox_window
  on public.private_gmail_send_attempts(connection_id,created_at);
create index private_gmail_send_attempts_unresolved_hash
  on public.private_gmail_send_attempts(user_id,connection_id,content_hash)
  where status in ('sending','acceptance_unknown');
alter table public.private_gmail_send_attempts enable row level security;
revoke all on public.private_gmail_send_attempts from public,anon,authenticated;
grant all on public.private_gmail_send_attempts to service_role;

create or replace function public.enforce_gmail_mailbox_send_limit()
returns trigger language plpgsql security definer set search_path=public as $$
declare mailbox_email text; recent_count integer;
begin
  select lower(trim(email)) into mailbox_email from gmail_connections where id=new.connection_id;
  if mailbox_email is null then raise exception 'Gmail connection is missing' using errcode='23503'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gmail-send-limit:'||mailbox_email,0));
  if exists(select 1 from agent_email_attempts where id=new.id) then return new; end if;
  new.created_at:=clock_timestamp();
  select count(*) into recent_count from (
    select a.created_at from agent_email_attempts a join gmail_connections c on c.id=a.connection_id
      where lower(trim(c.email))=mailbox_email and a.created_at>new.created_at-interval '24 hours'
    union all
    select a.created_at from private_gmail_send_attempts a join gmail_connections c on c.id=a.connection_id
      where lower(trim(c.email))=mailbox_email and a.created_at>new.created_at-interval '24 hours'
  ) attempts;
  if recent_count>=50 then
    raise exception 'This mailbox reached its CRM limit of 50 messages in 24 hours. Schedule later or wait for the limit to reset.'
      using errcode='PT429';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_gmail_mailbox_send_limit() from public,anon,authenticated;

create function public.lookup_private_gmail_send(
  p_actor uuid,p_connection uuid,p_request uuid,p_content_hash text,p_rfc_message_id text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare previous private_gmail_send_attempts;
begin
  select * into previous from private_gmail_send_attempts
    where request_id=p_request and user_id=p_actor and connection_id=p_connection;
  if not found then return jsonb_build_object('status','missing'); end if;
  if previous.content_hash<>p_content_hash or previous.rfc_message_id<>p_rfc_message_id then
    return jsonb_build_object('status','conflict');
  end if;
  if previous.status='sent' then
    return jsonb_build_object('status','sent','messageId',previous.provider_message_id,'threadId',previous.provider_thread_id);
  end if;
  return jsonb_build_object('status','uncertain');
end;
$$;

create function public.claim_private_gmail_send(
  p_actor uuid,p_connection uuid,p_request uuid,p_content_hash text,p_rfc_message_id text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare mailbox gmail_connections; previous private_gmail_send_attempts; recent_count integer;
begin
  if p_content_hash !~ '^[0-9a-f]{64}$' or p_rfc_message_id is null or length(p_rfc_message_id)>320 then
    raise exception 'Invalid private Gmail send request' using errcode='22023';
  end if;
  select * into mailbox from gmail_connections c where c.id=p_connection and c.user_id=p_actor
    and c.status='connected' and exists(select 1 from agency_members m where m.user_id=p_actor and m.active)
    for update;
  if mailbox.id is null then raise exception 'Gmail mailbox is unavailable' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gmail-send-limit:'||lower(trim(mailbox.email)),0));

  select * into previous from private_gmail_send_attempts where request_id=p_request for update;
  if found then
    if previous.user_id<>p_actor or previous.connection_id<>p_connection
      or previous.content_hash<>p_content_hash or previous.rfc_message_id<>p_rfc_message_id then
      return jsonb_build_object('status','conflict');
    end if;
    if previous.status='sent' then
      return jsonb_build_object('status','sent','messageId',previous.provider_message_id,'threadId',previous.provider_thread_id);
    end if;
    return jsonb_build_object('status','uncertain');
  end if;

  if exists(select 1 from private_gmail_send_attempts a
    where a.user_id=p_actor and a.connection_id=p_connection and a.content_hash=p_content_hash
      and a.status in ('sending','acceptance_unknown')) then
    return jsonb_build_object('status','uncertain');
  end if;

  select count(*) into recent_count from (
    select a.created_at from agent_email_attempts a join gmail_connections c on c.id=a.connection_id
      where lower(trim(c.email))=lower(trim(mailbox.email)) and a.created_at>clock_timestamp()-interval '24 hours'
    union all
    select a.created_at from private_gmail_send_attempts a join gmail_connections c on c.id=a.connection_id
      where lower(trim(c.email))=lower(trim(mailbox.email)) and a.created_at>clock_timestamp()-interval '24 hours'
  ) attempts;
  if recent_count>=50 then return jsonb_build_object('status','rate_limit'); end if;

  insert into private_gmail_send_attempts(request_id,user_id,connection_id,content_hash,rfc_message_id)
    values(p_request,p_actor,p_connection,p_content_hash,p_rfc_message_id);
  return jsonb_build_object('status','claimed');
end;
$$;

create function public.finish_private_gmail_send(
  p_actor uuid,p_connection uuid,p_request uuid,p_message_id text,p_thread_id text
) returns boolean language plpgsql security definer set search_path=public as $$
begin
  if p_message_id is null or p_message_id='' or p_thread_id is null or p_thread_id='' then return false; end if;
  update private_gmail_send_attempts set status='sent',provider_message_id=p_message_id,
    provider_thread_id=p_thread_id,accepted_at=now()
    where request_id=p_request and user_id=p_actor and connection_id=p_connection and status='sending';
  if found then return true; end if;
  return exists(select 1 from private_gmail_send_attempts where request_id=p_request and user_id=p_actor
    and connection_id=p_connection and status='sent' and provider_message_id=p_message_id and provider_thread_id=p_thread_id);
end;
$$;

create function public.mark_private_gmail_send_uncertain(
  p_actor uuid,p_connection uuid,p_request uuid
) returns boolean language plpgsql security definer set search_path=public as $$
begin
  update private_gmail_send_attempts set status='acceptance_unknown'
    where request_id=p_request and user_id=p_actor and connection_id=p_connection and status='sending';
  if found then return true; end if;
  return exists(select 1 from private_gmail_send_attempts where request_id=p_request and user_id=p_actor
    and connection_id=p_connection and status in ('acceptance_unknown','sent'));
end;
$$;

revoke all on function public.claim_private_gmail_send(uuid,uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.lookup_private_gmail_send(uuid,uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.finish_private_gmail_send(uuid,uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.mark_private_gmail_send_uncertain(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_private_gmail_send(uuid,uuid,uuid,text,text) to service_role;
grant execute on function public.lookup_private_gmail_send(uuid,uuid,uuid,text,text) to service_role;
grant execute on function public.finish_private_gmail_send(uuid,uuid,uuid,text,text) to service_role;
grant execute on function public.mark_private_gmail_send_uncertain(uuid,uuid,uuid) to service_role;

notify pgrst,'reload schema';
commit;
