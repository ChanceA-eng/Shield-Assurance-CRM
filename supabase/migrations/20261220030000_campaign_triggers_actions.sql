begin;

alter table public.email_campaign_drafts
  add column if not exists description text not null default '',
  add column if not exists enabled boolean not null default false,
  add column if not exists trigger_definition jsonb not null default '{"type":"manual"}'::jsonb,
  add column if not exists targeting_rules jsonb not null default '[]'::jsonb,
  add column if not exists actions jsonb not null default '[]'::jsonb,
  add column if not exists stop_conditions jsonb not null default '{"reply":true,"unsubscribe":true,"stage_change":true}'::jsonb,
  add column if not exists enrolled_count integer not null default 0,
  add column if not exists last_evaluated_at timestamptz;

create table public.email_campaign_enrollments (
  campaign_id uuid not null references public.email_campaign_drafts(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  status text not null default 'active'
    check (status in ('active','stopped','completed')),
  enrolled_at timestamptz not null default now(),
  stopped_at timestamptz,
  stop_reason text,
  enrolled_stage text,
  primary key(campaign_id,lead_id)
);

alter table public.email_campaign_enrollments enable row level security;
revoke all on public.email_campaign_enrollments from public,anon,authenticated;
grant all on public.email_campaign_enrollments to service_role;

create index if not exists email_campaign_enrollments_active_idx
  on public.email_campaign_enrollments(campaign_id,status);

commit;
