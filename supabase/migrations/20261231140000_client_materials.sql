begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('client-materials','client-materials',false,26214400,
  array['application/pdf','image/jpeg','image/png','image/webp','text/plain',
    'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

create table public.client_materials (
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(btrim(title)) between 1 and 160),
  category text not null default 'welcome'
    check(category in ('welcome','claims','billing','safety','general')),
  description text check(description is null or length(description) <= 500),
  file_name text not null check(length(btrim(file_name)) between 1 and 255),
  storage_path text not null unique,
  content_type text not null,
  file_size integer not null check(file_size between 1 and 26214400),
  active boolean not null default true,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.client_materials enable row level security;
revoke all on public.client_materials from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.client_materials to service_role;

create index client_materials_active_category_idx
  on public.client_materials(active,category,created_at desc);

notify pgrst,'reload schema';
commit;
