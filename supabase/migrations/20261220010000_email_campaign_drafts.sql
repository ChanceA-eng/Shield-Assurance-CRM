begin;

create table public.email_campaign_drafts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.agency_members(user_id),
  name text not null default '',
  status text not null default 'draft'
    check (status in ('draft','review','scheduled','launched','completed','archived')),
  provider text not null default 'instantly'
    check (provider in ('instantly','gmail','resend')),
  classification text not null default 'marketing'
    check (classification in ('transactional','marketing')),
  sender_accounts text[] not null default '{}',
  daily_limit integer not null default 10 check (daily_limit between 1 and 50),
  send_at timestamptz,
  timezone text not null default 'America/Phoenix',
  tracking_enabled boolean not null default true,
  audience jsonb not null default '[]'::jsonb,
  template_snapshot jsonb,
  message_drafts jsonb not null default '[]'::jsonb,
  preheader text not null default '',
  provider_campaign_id text,
  acknowledged boolean not null default false,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index email_campaign_drafts_owner_updated_idx
  on public.email_campaign_drafts(created_by,updated_at desc);

alter table public.email_campaign_drafts enable row level security;
revoke all on public.email_campaign_drafts from public,anon,authenticated;
grant all on public.email_campaign_drafts to service_role;

alter table public.scheduled_messages
  add column if not exists email_provider text,
  add column if not exists campaign_classification text,
  add column if not exists campaign_id uuid references public.email_campaign_drafts(id) on delete set null;
alter table public.scheduled_messages
  drop constraint if exists scheduled_messages_email_provider_check;
alter table public.scheduled_messages
  add constraint scheduled_messages_email_provider_check
  check (email_provider is null or email_provider in ('gmail','resend'));
alter table public.scheduled_messages
  drop constraint if exists scheduled_messages_campaign_classification_check;
alter table public.scheduled_messages
  add constraint scheduled_messages_campaign_classification_check
  check (campaign_classification is null or campaign_classification in ('transactional','marketing'));

create index if not exists scheduled_messages_campaign_idx
  on public.scheduled_messages(campaign_id,status,send_at);

create function public.schedule_email_campaign(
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
      body_document,auto_send_enabled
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
