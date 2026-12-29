begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('carrier-documents','carrier-documents',false,26214400,
  array['application/pdf','image/jpeg','image/png','image/webp','text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

create table public.carrier_platforms (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(btrim(name)) between 1 and 120),
  slug text not null unique,
  category text not null default 'carrier'
    check(category in ('carrier','mga','rater','finance','claims','government','technology','other')),
  portal_url text not null check(length(btrim(portal_url)) between 8 and 2048),
  logo_url text check(logo_url is null or length(btrim(logo_url)) between 8 and 2048),
  description text check(description is null or length(description) <= 500),
  lines_of_business text[] not null default '{}',
  states text[] not null default '{}',
  agency_code text check(agency_code is null or length(btrim(agency_code)) <= 120),
  support_name text check(support_name is null or length(btrim(support_name)) <= 120),
  support_email text check(support_email is null or length(btrim(support_email)) <= 254),
  support_phone text check(support_phone is null or length(btrim(support_phone)) <= 60),
  active boolean not null default true,
  default_pinned boolean not null default false,
  sort_order integer not null default 0 check(sort_order between 0 and 10000),
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.carrier_platforms enable row level security;
revoke all on public.carrier_platforms from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.carrier_platforms to service_role;

create table public.carrier_producer_codes (
  platform_id uuid not null references public.carrier_platforms(id) on delete cascade,
  member_id uuid not null references public.agency_members(user_id) on delete cascade,
  state text not null default '' check(length(state) <= 2),
  line_of_business text not null default '' check(length(line_of_business) <= 80),
  code text not null check(length(btrim(code)) between 1 and 120),
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key(platform_id,member_id,state,line_of_business)
);
alter table public.carrier_producer_codes enable row level security;
revoke all on public.carrier_producer_codes from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.carrier_producer_codes to service_role;

create table public.carrier_platform_pins (
  platform_id uuid not null references public.carrier_platforms(id) on delete cascade,
  member_id uuid not null references public.agency_members(user_id) on delete cascade,
  pinned boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key(platform_id,member_id)
);
alter table public.carrier_platform_pins enable row level security;
revoke all on public.carrier_platform_pins from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.carrier_platform_pins to service_role;

create table public.carrier_platform_documents (
  id uuid primary key default gen_random_uuid(),
  platform_id uuid not null references public.carrier_platforms(id) on delete cascade,
  file_name text not null check(length(btrim(file_name)) between 1 and 255),
  storage_path text not null unique,
  content_type text not null,
  file_size integer not null check(file_size between 1 and 26214400),
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.carrier_platform_documents enable row level security;
revoke all on public.carrier_platform_documents from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.carrier_platform_documents to service_role;

create index carrier_platforms_active_idx on public.carrier_platforms(active,sort_order,name);
create index carrier_producer_codes_member_idx on public.carrier_producer_codes(member_id,platform_id);
create index carrier_platform_documents_platform_idx on public.carrier_platform_documents(platform_id,created_at);

notify pgrst,'reload schema';
commit;
