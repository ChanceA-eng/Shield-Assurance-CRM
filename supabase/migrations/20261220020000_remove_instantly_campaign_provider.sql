begin;

update public.email_campaign_drafts
set provider='gmail',updated_at=now()
where provider='instantly';

alter table public.email_campaign_drafts
  drop constraint email_campaign_drafts_provider_check;
alter table public.email_campaign_drafts
  alter column provider set default 'gmail';
alter table public.email_campaign_drafts
  add constraint email_campaign_drafts_provider_check
  check (provider in ('gmail','resend'));

commit;
