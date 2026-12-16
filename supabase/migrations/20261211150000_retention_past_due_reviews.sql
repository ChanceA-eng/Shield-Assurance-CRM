begin;

create or replace function public.validate_renewal_review()
returns trigger language plpgsql set search_path=public as $$
declare source_policy public.policies%rowtype;
  next_policy public.policies%rowtype;
begin
  select * into source_policy from public.policies where id=new.policy_id for share;
  if source_policy.id is null
    or coalesce(source_policy.account_id, source_policy.client_id) is distinct from new.account_id
    or coalesce(source_policy.renewal_date, source_policy.expiration_date) is distinct from new.renewal_term
    or lower(source_policy.status) not in ('active', 'issued', 'bound', 'in_force', 'inforce', 'expired', 'lapsed') then
    raise exception 'The policy renewal term changed. Reload the renewal before saving.' using errcode='40001';
  end if;
  if new.status = 'renewed' then
    select * into next_policy from public.policies where id=new.next_policy_id;
    if next_policy.id is null
      or coalesce(next_policy.account_id, next_policy.client_id) is distinct from new.account_id
      or next_policy.prior_policy_id is distinct from new.policy_id
      or lower(next_policy.status) not in ('active', 'issued', 'bound', 'in_force', 'inforce') then
      raise exception 'Link the renewed term created from this policy on the same account.' using errcode='23514';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function public.validate_renewal_review() from public, anon, authenticated;
commit;
