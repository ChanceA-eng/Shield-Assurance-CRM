create table public.lead_documents (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete restrict,
  file_name text not null,
  content_type text not null,
  file_size integer not null check (file_size > 0 and file_size <= 26214400),
  storage_path text not null unique,
  uploaded_by uuid not null,
  uploaded_at timestamptz not null default now()
);
create index lead_documents_lead_idx on public.lead_documents(lead_id, uploaded_at desc, id);
alter table public.lead_documents enable row level security;
revoke all on public.lead_documents from anon, authenticated;
grant all on public.lead_documents to service_role;
