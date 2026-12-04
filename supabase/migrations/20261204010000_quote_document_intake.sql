begin;

create table public.quote_intake_jobs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  lead_id uuid references public.leads(id) on delete set null,
  file_id uuid not null unique references public.client_files(id) on delete restrict,
  state text not null default 'queued' check (state in ('queued','processing','completed','failed')),
  attempts integer not null default 0,
  lease_id uuid,
  lease_until timestamptz,
  result jsonb,
  error_code text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index quote_intake_jobs_account on public.quote_intake_jobs(client_id,created_at desc,id);
create index quote_intake_jobs_queue on public.quote_intake_jobs(state,created_at);
alter table public.quote_intake_jobs enable row level security;
revoke all on public.quote_intake_jobs from public,anon,authenticated;
grant all on public.quote_intake_jobs to service_role;

create table public.quote_intake_worker_status (
  id boolean primary key default true check(id),
  seen_at timestamptz not null
);
alter table public.quote_intake_worker_status enable row level security;
revoke all on public.quote_intake_worker_status from public,anon,authenticated;
grant all on public.quote_intake_worker_status to service_role;

do $$
begin
  if to_regclass('storage.buckets') is not null and exists (
    select 1 from information_schema.columns
    where table_schema='storage' and table_name='buckets' and column_name='allowed_mime_types'
  ) then
    execute $q$update storage.buckets set allowed_mime_types = array[
      'application/pdf','image/jpeg','image/png','image/gif','image/webp','image/heic','image/heif','image/tiff',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv','text/plain','message/rfc822','application/vnd.ms-outlook'
    ]::text[] where id='account-documents'$q$;
  end if;
end;
$$;

create or replace function public.claim_document_deletion(p_account_id uuid,p_file_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare document public.client_files%rowtype;
begin
  select * into document from public.client_files where id=p_file_id and client_id=p_account_id for update;
  if not found then raise exception 'Document not found on this account.' using errcode='P0002'; end if;
  if exists(select 1 from public.placement_documents where file_id=p_file_id)
    or exists(select 1 from public.quote_intake_jobs where file_id=p_file_id) then
    raise exception 'This document is retained as quote or policy evidence and cannot be deleted.' using errcode='23514';
  end if;
  update public.client_files set status='deletion_pending' where id=p_file_id;
  return to_jsonb(document);
end;
$$;

create function public.enqueue_quote_intake(p_account uuid,p_lead uuid,p_file uuid,p_actor text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare document public.client_files%rowtype; job public.quote_intake_jobs%rowtype;
begin
  if nullif(trim(p_actor),'') is null then raise exception 'An authenticated operator is required.' using errcode='22023'; end if;
  if p_lead is not null and not exists(select 1 from public.leads where id=p_lead and account_id=p_account) then
    raise exception 'The lead is not linked to this account.' using errcode='23514';
  end if;
  select * into document from public.client_files where id=p_file and client_id=p_account for update;
  if not found or document.status is distinct from 'stored' or document.metadata->>'source_kind' is distinct from 'stored'
    or nullif(document.metadata#>>'{storage,path}','') is null then
    raise exception 'Choose a stored document on this account.' using errcode='23514';
  end if;
  insert into public.quote_intake_jobs(client_id,lead_id,file_id,created_by)
    values(p_account,p_lead,p_file,p_actor) on conflict(file_id) do nothing;
  select * into job from public.quote_intake_jobs where file_id=p_file and client_id=p_account;
  return to_jsonb(job);
end;
$$;

create function public.claim_quote_intake() returns jsonb
language plpgsql security definer set search_path=public as $$
declare job public.quote_intake_jobs%rowtype;
begin
  update public.quote_intake_jobs set state='failed',error_code='worker_interrupted',
    lease_id=null,lease_until=null,updated_at=now()
    where state='processing' and lease_until < now() and attempts >= 3;
  select * into job from public.quote_intake_jobs
    where (state='queued' or (state='processing' and lease_until < now())) and attempts < 3
    order by created_at for update skip locked limit 1;
  if not found then return null; end if;
  update public.quote_intake_jobs set state='processing',attempts=attempts+1,
    lease_id=gen_random_uuid(),lease_until=now()+interval '30 minutes',error_code=null,updated_at=now()
    where id=job.id returning * into job;
  return to_jsonb(job);
end;
$$;

create function public.finish_quote_intake(p_id uuid,p_lease uuid,p_result jsonb,p_error text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare job public.quote_intake_jobs%rowtype; entry jsonb; fields jsonb; quote_id uuid;
begin
  select * into job from public.quote_intake_jobs where id=p_id for update;
  if not found or job.state <> 'processing' or job.lease_id is distinct from p_lease or job.lease_until < now() then
    raise exception 'Quote processing lease expired.' using errcode='40001';
  end if;
  if p_error is not null then
    if p_error not in ('unreadable','unsupported','encrypted','unsafe','too_large','processing_failed','storage_unavailable') then
      raise exception 'Invalid processing error.' using errcode='22023';
    end if;
    update public.quote_intake_jobs set state='failed',error_code=p_error,lease_id=null,lease_until=null,updated_at=now()
      where id=p_id returning * into job;
    return to_jsonb(job);
  end if;
  if p_result is null or jsonb_typeof(p_result) <> 'array' or jsonb_array_length(p_result) > 20 or octet_length(p_result::text) > 3500000 then
    raise exception 'Invalid quote extraction result.' using errcode='22023';
  end if;
  for entry in select value from jsonb_array_elements(p_result) loop
    fields:=entry->'quote';
    if fields is null or fields='null'::jsonb then continue; end if;
    quote_id:=(entry->>'quote_id')::uuid;
    insert into public.quote_options(id,client_id,lead_id,source_lead_id,carrier,line_of_business,premium,
      effective_date,expiration_date,limits,deductibles,notes,status,created_by,updated_by)
    values(quote_id,job.client_id,job.lead_id,job.lead_id,fields->>'carrier',fields->>'line_of_business',
      (fields->>'premium')::numeric,nullif(fields->>'effective_date','')::date,nullif(fields->>'expiration_date','')::date,
      coalesce(fields->>'limits',''),coalesce(fields->>'deductibles',''),coalesce(fields->>'notes',''),'draft',job.created_by,job.created_by);
    perform public.attach_placement_document(job.client_id,null,quote_id,job.file_id,job.created_by);
  end loop;
  update public.quote_intake_jobs set state='completed',result=p_result,error_code=null,
    lease_id=null,lease_until=null,updated_at=now() where id=p_id returning * into job;
  return to_jsonb(job);
end;
$$;

revoke all on function public.enqueue_quote_intake(uuid,uuid,uuid,text),public.claim_quote_intake(),public.finish_quote_intake(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.enqueue_quote_intake(uuid,uuid,uuid,text),public.claim_quote_intake(),public.finish_quote_intake(uuid,uuid,jsonb,text) to service_role;
notify pgrst,'reload schema';
commit;
