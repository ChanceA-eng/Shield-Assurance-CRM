begin;

create table public.private_account_addresses (
  user_id uuid primary key references auth.users(id) on delete cascade,
  street text not null default '' check (length(street) <= 200),
  unit text not null default '' check (length(unit) <= 100),
  city text not null default '' check (length(city) <= 100),
  region text not null default '' check (length(region) <= 100),
  postal_code text not null default '' check (length(postal_code) <= 30),
  country text not null default '' check (length(country) <= 100)
);
alter table public.private_account_addresses enable row level security;
revoke all on public.private_account_addresses from public, anon, authenticated;
grant select, insert, update on public.private_account_addresses to service_role;

notify pgrst, 'reload schema';
commit;
