create table if not exists public.lead_underwriting_packet_exports (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  generated_by uuid not null references auth.users(id),
  generated_by_name text not null,
  carrier text,
  file_count integer not null default 0 check (file_count >= 0 and file_count <= 100),
  file_ids jsonb not null default '[]'::jsonb,
  missing_items jsonb not null default '[]'::jsonb,
  summary_sha256 text not null,
  created_at timestamptz not null default now()
);

create index if not exists lead_underwriting_packet_exports_lead_created_idx
  on public.lead_underwriting_packet_exports(lead_id, created_at desc);

alter table public.lead_underwriting_packet_exports enable row level security;
drop policy if exists "staff reads lead underwriting packet exports" on public.lead_underwriting_packet_exports;
create policy "staff reads lead underwriting packet exports"
  on public.lead_underwriting_packet_exports for select to authenticated
  using (exists (
    select 1 from public.leads l
    where l.id = lead_underwriting_packet_exports.lead_id
      and public.agency_session_allowed()
  ));

revoke all on public.lead_underwriting_packet_exports from anon, authenticated;
grant select on public.lead_underwriting_packet_exports to authenticated;
grant select, insert on public.lead_underwriting_packet_exports to service_role;
