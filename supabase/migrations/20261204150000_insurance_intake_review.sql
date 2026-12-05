begin;

alter table public.quote_options add column details jsonb not null default '{}'::jsonb
  check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 80000);

alter table public.quote_intake_jobs
  add column purpose text not null default 'quote' check (purpose in ('quote', 'policy')),
  add column reviewed_sources integer[] not null default '{}',
  add column reviewed_records jsonb not null default '{}'::jsonb;

create function public.enqueue_insurance_intake(p_account uuid,p_lead uuid,p_file uuid,p_actor text,p_purpose text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare document public.client_files%rowtype; job public.quote_intake_jobs%rowtype;
begin
  if p_purpose is null or p_purpose not in ('quote','policy') then raise exception 'Invalid document purpose.' using errcode='22023'; end if;
  if nullif(trim(p_actor),'') is null then raise exception 'An authenticated operator is required.' using errcode='22023'; end if;
  if p_lead is not null and not exists(select 1 from public.leads where id=p_lead and account_id=p_account) then
    raise exception 'The lead is not linked to this account.' using errcode='23514';
  end if;
  select * into document from public.client_files where id=p_file and client_id=p_account for update;
  if not found or document.status is distinct from 'stored' or document.metadata->>'source_kind' is distinct from 'stored'
    or nullif(document.metadata#>>'{storage,path}','') is null then
    raise exception 'Choose a stored document on this account.' using errcode='23514';
  end if;
  insert into public.quote_intake_jobs(client_id,lead_id,file_id,created_by,purpose)
    values(p_account,p_lead,p_file,p_actor,p_purpose) on conflict(file_id) do nothing;
  select * into job from public.quote_intake_jobs where file_id=p_file and client_id=p_account;
  if job.purpose <> p_purpose then raise exception 'Document already queued for a different purpose.' using errcode='23514'; end if;
  return to_jsonb(job);
end;
$$;

create or replace function public.finish_quote_intake(p_id uuid,p_lease uuid,p_result jsonb,p_error text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare job public.quote_intake_jobs%rowtype; clean_result jsonb;
begin
  select * into job from public.quote_intake_jobs where id=p_id for update;
  if not found or job.state <> 'processing' or job.lease_id is distinct from p_lease or job.lease_until < now() then
    raise exception 'Document processing lease expired.' using errcode='40001';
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
    raise exception 'Invalid extraction result.' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(value || '{"quote_id":null}'::jsonb order by ordinality),'[]'::jsonb)
    into clean_result from jsonb_array_elements(p_result) with ordinality;
  update public.quote_intake_jobs set state='completed',result=clean_result,error_code=null,
    lease_id=null,lease_until=null,updated_at=now() where id=p_id returning * into job;
  return to_jsonb(job);
end;
$$;

create function public.mark_insurance_intake_reviewed(p_account uuid,p_job uuid,p_index integer,p_record uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare job public.quote_intake_jobs%rowtype;
begin
  select * into job from public.quote_intake_jobs where id=p_job and client_id=p_account for update;
  if not found or job.state <> 'completed' or p_index is null or p_index < 0 or p_index >= jsonb_array_length(job.result) then
    raise exception 'Document review is unavailable.' using errcode='23514';
  end if;
  if not exists(select 1 from public.placement_documents
    where file_id=job.file_id and ((job.purpose='quote' and quote_id=p_record) or (job.purpose='policy' and policy_id=p_record))) then
    raise exception 'Save the reviewed record and link its original first.' using errcode='23514';
  end if;
  if p_index=any(job.reviewed_sources) then
    if job.reviewed_records->>p_index::text is distinct from p_record::text then
      raise exception 'This document source was already reviewed for a different record.' using errcode='23505';
    end if;
    return true;
  end if;
  update public.quote_intake_jobs set reviewed_sources=array_append(reviewed_sources,p_index),
    reviewed_records=jsonb_set(reviewed_records,array[p_index::text],to_jsonb(p_record::text),true),updated_at=now()
    where id=p_job;
  return true;
end;
$$;

create or replace function public.record_policy_placement_atomic(
  p_request_id uuid,p_account_id uuid,p_lead_id uuid,p_policy jsonb,p_asset_ids uuid[],
  p_confirmation jsonb,p_actor text,p_quote_id uuid default null,p_quote_version timestamptz default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare prior public.policy_confirmation_evidence%rowtype; result jsonb; issued_id uuid; confirmed_on date;
  file_id uuid; confirmation_data jsonb; document public.client_files%rowtype;
begin
  if p_confirmation is null or jsonb_typeof(p_confirmation)<>'object'
    or p_confirmation->'attested' is distinct from 'true'::jsonb or nullif(trim(p_actor),'') is null then
    raise exception 'Carrier confirmation evidence and operator attestation are required.' using errcode='22023';
  end if;
  if p_confirmation ? 'reviewed_details' and (
    jsonb_typeof(p_confirmation->'reviewed_details') <> 'object'
    or octet_length((p_confirmation->'reviewed_details')::text) > 80000
    or exists(select 1 from jsonb_each(p_confirmation->'reviewed_details') entry
      where entry.key not in ('coverage_limits','deductibles','vehicles','drivers','properties','additional_details')
        or jsonb_typeof(entry.value) <> 'string' or length(entry.value#>>'{}') > 12000)
  ) then raise exception 'Invalid reviewed coverage details.' using errcode='22023'; end if;
  if coalesce(p_confirmation->>'confirmed_on','') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'A valid carrier confirmation date is required.' using errcode='22023';
  end if;
  confirmed_on:=(p_confirmation->>'confirmed_on')::date;
  if confirmed_on>(now() at time zone 'America/Phoenix')::date then
    raise exception 'Carrier confirmation cannot be dated in the future.' using errcode='22023';
  end if;
  file_id:=nullif(p_confirmation->>'file_id','')::uuid;
  if file_id is null and length(trim(coalesce(p_confirmation->>'reference',''))) not between 1 and 500 then
    raise exception 'Supply an uploaded carrier document or a carrier confirmation reference.' using errcode='22023';
  end if;
  if length(coalesce(p_confirmation->>'reference',''))>500 then
    raise exception 'Carrier confirmation reference is too long.' using errcode='22023';
  end if;
  confirmation_data:=jsonb_build_object('confirmed_on',confirmed_on,'reference',trim(coalesce(p_confirmation->>'reference','')),
    'file_id',file_id,'attested',true) || case when p_confirmation ? 'reviewed_details'
      then jsonb_build_object('reviewed_details',p_confirmation->'reviewed_details') else '{}'::jsonb end;
  perform pg_advisory_xact_lock(hashtextextended('placement:'||p_request_id::text,0));
  select * into prior from public.policy_confirmation_evidence where request_id=p_request_id;
  if found and prior.confirmation-'file_snapshot' is distinct from confirmation_data then
    raise exception 'Issuance ID reused with different carrier evidence.' using errcode='23505';
  end if;
  if not found then
    if exists(select 1 from public.policy_issue_operations where request_id=p_request_id) then
      raise exception 'Issuance ID belongs to an earlier placement; use its existing policy.' using errcode='23505';
    end if;
    if p_policy->>'source' in ('Renewal','Rewrite') and (p_lead_id is not null or p_policy->>'prior_policy_id' is null) then
      raise exception 'Renewals and rewrites require a previous account policy, not lead completion.' using errcode='23514';
    end if;
    if file_id is not null then
      select * into document from public.client_files where id=file_id and client_id=p_account_id for share;
      if not found or document.status is distinct from 'stored' or document.metadata->>'source_kind' is distinct from 'stored'
        or nullif(document.metadata#>>'{storage,path}','') is null then
        raise exception 'Carrier evidence must be a stored document on this account.' using errcode='23514';
      end if;
    end if;
  end if;
  perform set_config('app.policy_actor',p_actor,true);
  result:=public.issue_policy_with_assets_atomic(p_request_id,p_account_id,p_lead_id,p_policy,p_asset_ids,p_quote_id,p_quote_version);
  issued_id:=(result#>>'{policy,id}')::uuid;
  if prior.policy_id is null then
    insert into public.policy_confirmation_evidence(policy_id,request_id,confirmation,recorded_by)
      values(issued_id,p_request_id,confirmation_data||case when file_id is null then '{}'::jsonb
        else jsonb_build_object('file_snapshot',to_jsonb(document)) end,p_actor);
    if file_id is not null then perform public.attach_placement_document(p_account_id,issued_id,null,file_id,p_actor); end if;
  end if;
  return result;
end;
$$;

revoke all on function public.enqueue_insurance_intake(uuid,uuid,uuid,text,text),
  public.mark_insurance_intake_reviewed(uuid,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.enqueue_insurance_intake(uuid,uuid,uuid,text,text),
  public.mark_insurance_intake_reviewed(uuid,uuid,integer,uuid) to service_role;
notify pgrst,'reload schema';
commit;
