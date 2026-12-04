begin;

create function public.renew_quote_intake(p_id uuid, p_lease uuid) returns boolean
language plpgsql security definer set search_path=public as $$
begin
  update public.quote_intake_jobs
    set lease_until=now()+interval '30 minutes',updated_at=now()
    where id=p_id and state='processing' and lease_id=p_lease and lease_until>now();
  return found;
end;
$$;

revoke all on function public.renew_quote_intake(uuid,uuid) from public,anon,authenticated;
grant execute on function public.renew_quote_intake(uuid,uuid) to service_role;

commit;
