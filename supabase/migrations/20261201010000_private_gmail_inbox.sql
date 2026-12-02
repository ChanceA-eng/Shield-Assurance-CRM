begin;

alter table public.gmail_connections add column private_read_enabled boolean not null default false;
alter table public.gmail_oauth_states drop constraint gmail_oauth_states_scope_mode_check;
alter table public.gmail_oauth_states add constraint gmail_oauth_states_scope_mode_check
  check (scope_mode in ('shared_sync', 'send_only', 'private_read'));

create or replace function public.connect_personal_gmail(
  p_user uuid, p_email text, p_refresh text, p_access text, p_expires timestamptz
) returns uuid language plpgsql security definer set search_path=public as $$
declare result uuid; old_email text; old_sync_enabled boolean; old_status text;
begin
  perform pg_advisory_xact_lock(hashtext('gmail-connect'));
  if not exists(select 1 from agency_members where user_id=p_user and active) then
    raise exception 'Active membership required' using errcode='42501';
  end if;
  select email,sync_enabled,status into old_email,old_sync_enabled,old_status from gmail_connections where user_id=p_user;
  if old_email is not null and old_email<>p_email then
    raise exception 'A different mailbox cannot replace an existing mailbox; disconnect it first' using errcode='22023';
  end if;
  if old_sync_enabled is true and old_status <> 'disconnected' then
    raise exception 'This mailbox already has a shared CRM sync connection. Keep its existing authorization or disconnect it before changing access.' using errcode='22023';
  end if;
  insert into gmail_connections(user_id,email,sync_enabled,private_read_enabled,sync_requested_at)
    values(p_user,p_email,false,false,null)
    on conflict(user_id) do update set status='connected',last_error=null,sync_enabled=false,
      private_read_enabled=false,sync_requested_at=null returning id into result;
  insert into gmail_tokens(connection_id,refresh_secret,access_secret,access_expires_at)
    values(result,p_refresh,p_access,p_expires) on conflict(connection_id) do update
      set refresh_secret=p_refresh,access_secret=p_access,access_expires_at=p_expires,token_lock=null,token_lease_until=null;
  insert into agency_audit(actor_id,target_id,action) values(p_user,result,'gmail_connected_send_only');
  return result;
end;
$$;

create or replace function public.connect_agent_gmail(
  p_user uuid,p_email text,p_refresh text,p_access text,p_expires timestamptz
) returns uuid language plpgsql security definer set search_path=public as $$
declare result uuid; old_email text; old_sync_enabled boolean;
begin
  perform pg_advisory_xact_lock(hashtext('gmail-connect'));
  if not exists(select 1 from agency_members where user_id=p_user and active) then
    raise exception 'Active membership required' using errcode='42501';
  end if;
  select email,sync_enabled into old_email,old_sync_enabled from gmail_connections where user_id=p_user;
  if old_email is not null and old_email<>p_email then
    raise exception 'A different mailbox cannot replace an existing mailbox; contact the owner for a reviewed migration' using errcode='22023';
  end if;
  insert into gmail_connections(user_id,email,sync_enabled,private_read_enabled) values(p_user,p_email,true,false)
    on conflict(user_id) do update set status='connected',last_error=null,sync_requested_at=now(),
      history_id=case when gmail_connections.sync_enabled then gmail_connections.history_id else null end,
      bootstrap_complete=case when gmail_connections.sync_enabled then gmail_connections.bootstrap_complete else false end,
      sync_enabled=true,private_read_enabled=false
    returning id into result;
  if old_sync_enabled is false then
    delete from gmail_sync_pages where connection_id=result;
  end if;
  insert into gmail_tokens(connection_id,refresh_secret,access_secret,access_expires_at)
    values(result,p_refresh,p_access,p_expires) on conflict(connection_id) do update
      set refresh_secret=p_refresh,access_secret=p_access,access_expires_at=p_expires,token_lock=null,token_lease_until=null;
  insert into agency_audit(actor_id,target_id,action) values(p_user,result,'gmail_connected');
  return result;
end;
$$;

create function public.connect_private_gmail(
  p_user uuid, p_email text, p_refresh text, p_access text, p_expires timestamptz
) returns uuid language plpgsql security definer set search_path=public as $$
declare result uuid;
begin
  result := public.connect_personal_gmail(p_user,p_email,p_refresh,p_access,p_expires);
  update gmail_connections set private_read_enabled=true where id=result;
  insert into agency_audit(actor_id,target_id,action) values(p_user,result,'gmail_connected_private_read');
  return result;
end;
$$;
revoke all on function public.connect_private_gmail(uuid,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.connect_private_gmail(uuid,text,text,text,timestamptz) to service_role;

create function public.private_gmail_contacts(p_actor uuid,p_search text)
returns table(kind text,id uuid,name text,email text)
language sql stable security definer set search_path=public as $$
  select candidates.kind,candidates.id,candidates.name,candidates.email from (
    select 'client'::text as kind,c.id,c.full_name as name,c.email from clients c
    union all
    select 'lead'::text,l.id,l.full_name,l.email from leads l where l.archived_at is null
  ) candidates
  where length(trim(p_search)) between 2 and 200
    and (strpos(lower(coalesce(candidates.name,'')),lower(trim(p_search)))>0
      or strpos(lower(coalesce(candidates.email,'')),lower(trim(p_search)))>0)
    and team_conversation_allowed(p_actor,candidates.kind,candidates.id)
  order by candidates.name,candidates.id limit 20;
$$;
revoke all on function public.private_gmail_contacts(uuid,text) from public,anon,authenticated;
grant execute on function public.private_gmail_contacts(uuid,text) to service_role;

create function public.private_gmail_matches(p_actor uuid,p_emails text[])
returns table(email text) language sql stable security definer set search_path=public as $$
  select distinct lower(trim(candidates.email)) from (
    select 'client'::text as kind,c.id,c.email from clients c
    union all
    select 'lead'::text,l.id,l.email from leads l where l.archived_at is null
  ) candidates
  where cardinality(p_emails)<=200 and lower(trim(candidates.email))=any(p_emails)
    and team_conversation_allowed(p_actor,candidates.kind,candidates.id);
$$;
revoke all on function public.private_gmail_matches(uuid,text[]) from public,anon,authenticated;
grant execute on function public.private_gmail_matches(uuid,text[]) to service_role;

create function public.link_private_gmail_thread(
  p_actor uuid,p_connection uuid,p_thread text,p_type text,p_record uuid,p_messages jsonb
) returns integer language plpgsql security definer set search_path=public as $$
declare
  conn gmail_connections; previous gmail_thread_links; account uuid; lead uuid;
  message jsonb; saved uuid; linked uuid; total integer:=0;
begin
  perform pg_advisory_xact_lock(hashtext('gmail-ingest'));
  select * into conn from gmail_connections where id=p_connection and user_id=p_actor
    and status='connected' and (private_read_enabled or sync_enabled) for update;
  if conn.id is null or not team_conversation_allowed(p_actor,p_type,p_record) then
    raise exception 'Mailbox or record access is unavailable' using errcode='42501';
  end if;
  if p_thread is null or p_thread !~ '^[a-zA-Z0-9_-]{1,128}$' or jsonb_typeof(p_messages) is distinct from 'array'
    or jsonb_array_length(p_messages)<1 or jsonb_array_length(p_messages)>100 then
    raise exception 'Invalid Gmail conversation' using errcode='22023';
  end if;
  if p_type='client' then account:=p_record;
  else lead:=p_record; select account_id into account from leads where id=p_record; end if;
  if not team_record_dispatch_allowed(p_actor,lead,account) then
    raise exception 'Mailbox or record access is unavailable' using errcode='42501';
  end if;
  select * into previous from gmail_thread_links where connection_id=conn.id and gmail_thread_id=p_thread for update;
  if found and previous.status='linked'
    and (previous.client_id is distinct from account or (account is null and previous.lead_id is distinct from lead)) then
    raise exception 'This Gmail conversation is already linked to another record' using errcode='23505';
  end if;
  insert into gmail_thread_links(connection_id,gmail_thread_id,client_id,lead_id,status,reason)
    values(conn.id,p_thread,account,lead,'linked',null)
    on conflict(connection_id,gmail_thread_id) do update
      set client_id=excluded.client_id,lead_id=excluded.lead_id,status='linked',reason=null;
  for message in select value from jsonb_array_elements(p_messages) loop
    if coalesce(message->>'id','') !~ '^[a-zA-Z0-9_-]{1,128}$'
      or coalesce(message->>'direction','') not in ('inbound','outbound')
      or length(coalesce(message->>'body',''))>2000000 then
      raise exception 'Invalid Gmail message' using errcode='22023';
    end if;
    select communication_id into linked from gmail_message_links
      where connection_id=conn.id and gmail_message_id=message->>'id';
    if linked is not null then
      if not exists(select 1 from communication_log m where m.id=linked
        and m.client_id is not distinct from account
        and (account is not null or m.metadata->>'lead_id'=lead::text)) then
        raise exception 'A Gmail message is already linked to another record' using errcode='23505';
      end if;
      continue;
    end if;
    insert into communication_log(client_id,channel,direction,subject,body,automation_type,sent_at,read_at,metadata)
      values(account,'email',message->>'direction',message->>'subject',message->>'body','gmail_sync',
        (message->>'sent_at')::timestamptz,now(),
        jsonb_build_object('provider','gmail','gmail_origin',true,'gmail_connection_id',conn.id,'agent_user_id',p_actor,
          'from',message->>'from','to',message->>'to','lead_id',lead,'gmail_message_id',message->>'id',
          'gmail_thread_id',p_thread,'rfc_message_id',message->>'rfc_message_id',
          'in_reply_to',message->>'in_reply_to','references',message->>'references',
          'historical_import',true,'attachments',message->'attachments'))
      returning id into saved;
    insert into gmail_message_links(connection_id,gmail_message_id,gmail_thread_id,communication_id)
      values(conn.id,message->>'id',p_thread,saved);
    total:=total+1;
  end loop;
  return total;
end;
$$;
revoke all on function public.link_private_gmail_thread(uuid,uuid,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.link_private_gmail_thread(uuid,uuid,text,text,uuid,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
