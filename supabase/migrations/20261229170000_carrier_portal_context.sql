begin;

alter table public.carrier_platforms
  add column aliases text[] not null default '{}',
  add column audience text not null default 'staff' check(audience in ('staff','managers'));

alter table public.carrier_platforms drop constraint carrier_platforms_category_check;
alter table public.carrier_platforms add constraint carrier_platforms_category_check
  check(category in ('carrier','mga','rater','finance','claims','government','technology','internal','other'));

notify pgrst,'reload schema';
commit;
