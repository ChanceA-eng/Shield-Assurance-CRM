create table if not exists public.underwriting_packet_exports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  generated_by uuid not null references auth.users(id),
  generated_by_name text not null,
  carrier text,
  file_count integer not null default 0 check (file_count >= 0 and file_count <= 100),
  file_ids jsonb not null default '[]'::jsonb,
  missing_items jsonb not null default '[]'::jsonb,
  summary_sha256 text not null,
  created_at timestamptz not null default now()
);

create index if not exists underwriting_packet_exports_client_created_idx
  on public.underwriting_packet_exports(client_id, created_at desc);

alter table public.underwriting_packet_exports enable row level security;

drop policy if exists "staff reads underwriting packet exports" on public.underwriting_packet_exports;
create policy "staff reads underwriting packet exports"
  on public.underwriting_packet_exports for select to authenticated
  using (exists (
    select 1 from public.clients c
    where c.id = underwriting_packet_exports.client_id
      and public.agency_session_allowed()
  ));

revoke all on public.underwriting_packet_exports from anon, authenticated;
grant select on public.underwriting_packet_exports to authenticated;
grant select, insert on public.underwriting_packet_exports to service_role;
