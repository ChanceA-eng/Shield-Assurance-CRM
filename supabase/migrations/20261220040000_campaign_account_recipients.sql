begin;

alter table public.email_campaign_enrollments
  drop constraint email_campaign_enrollments_pkey;
alter table public.email_campaign_enrollments
  alter column lead_id drop not null,
  add column if not exists client_id uuid references public.clients(id) on delete cascade;
alter table public.email_campaign_enrollments
  add constraint email_campaign_enrollments_target_check
  check ((lead_id is not null) <> (client_id is not null));
create unique index email_campaign_enrollments_lead_idx
  on public.email_campaign_enrollments(campaign_id, lead_id);
create unique index email_campaign_enrollments_client_idx
  on public.email_campaign_enrollments(campaign_id, client_id);

commit;