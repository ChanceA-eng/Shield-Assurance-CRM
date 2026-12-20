begin;

alter table public.scheduled_messages
  add column if not exists preheader text;

create or replace function public.schedule_email_campaign(
  p_actor uuid,
  p_campaign uuid,
  p_rows jsonb
) returns boolean language plpgsql security definer set search_path=public as $$
declare
  item jsonb;
begin
  if not exists (
    select 1 from email_campaign_drafts
    where id=p_campaign and created_by=p_actor and status in ('draft','review')
  ) then
    raise exception 'Campaign draft is unavailable.' using errcode='PT409';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows)=0 or jsonb_array_length(p_rows)>1000 then
    raise exception 'A campaign must contain 1-1000 messages.' using errcode='22023';
  end if;

  foreach item in array (
    select array_agg(value) from jsonb_array_elements(p_rows) value
  ) loop
    insert into scheduled_messages (
      lead_id,send_at,channel,subject,body,status,agent_user_id,gmail_connection_id,
      approved_sender,approved_recipient,sales_template,email_provider,campaign_classification,campaign_id,
      body_document,preheader,auto_send_enabled
    ) values (
      (item->>'lead_id')::uuid,
      (item->>'send_at')::timestamptz,
      'email',
      item->>'subject',
      item->>'body',
      'pending',
      (item->>'agent_user_id')::uuid,
      nullif(item->>'gmail_connection_id','')::uuid,
      item->'approved_sender',
      item->>'approved_recipient',
      item->'sales_template',
      item->>'email_provider',
      item->>'campaign_classification',
      p_campaign,
      item->'body_document',
      nullif(item->>'preheader',''),
      true
    );
  end loop;

  update email_campaign_drafts
  set status='scheduled',updated_at=now(),last_error=null
  where id=p_campaign and created_by=p_actor;
  return true;
end;
$$;

revoke all on function public.schedule_email_campaign(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.schedule_email_campaign(uuid,uuid,jsonb) to service_role;

commit;
