begin;

-- Roles: one pick fills in a sensible permission set that the admin can still
-- adjust before saving. Roles are templates only; they never change a member who
-- already has access. Record visibility follows the scope on each permission:
-- members see the whole book (agency) but edit only records they own (assigned).
do $$
declare
  producer jsonb := '{
    "dashboard.view":"assigned",
    "leads.view":"agency","leads.edit":"assigned",
    "accounts.view":"agency","accounts.edit":"assigned",
    "policies.view":"agency","policies.edit":"assigned",
    "documents.view":"agency","documents.edit":"assigned",
    "intake.manage":"assigned",
    "messages.view":"assigned","messages.send":"assigned",
    "tasks.view":"assigned","tasks.edit":"assigned",
    "calendar.view":"assigned","calendar.edit":"assigned",
    "content.view":"agency","knowledge.view":"agency"
  }';
  csr jsonb := '{
    "dashboard.view":"assigned",
    "leads.view":"assigned",
    "accounts.view":"agency","accounts.edit":"assigned",
    "policies.view":"agency","policies.edit":"assigned",
    "documents.view":"agency","documents.edit":"assigned",
    "intake.manage":"assigned",
    "messages.view":"assigned","messages.send":"assigned",
    "tasks.view":"assigned","tasks.edit":"assigned",
    "calendar.view":"assigned","calendar.edit":"assigned",
    "knowledge.view":"agency"
  }';
  marketing jsonb := '{
    "dashboard.view":"assigned",
    "social.view":"agency","social.edit":"agency",
    "content.view":"agency","content.edit":"agency",
    "tasks.view":"self","tasks.edit":"self"
  }';
  reviewer jsonb := '{
    "dashboard.view":"agency",
    "leads.view":"agency","accounts.view":"agency","policies.view":"agency","documents.view":"agency",
    "reports.view":"agency","social.view":"agency","content.view":"agency","knowledge.view":"agency"
  }';
  admin jsonb;
begin
  select grants into admin from public.team_role_bundles where id='admin';
  perform public.team_validate_access(producer);
  perform public.team_validate_access(csr);
  perform public.team_validate_access(marketing);
  perform public.team_validate_access(reviewer);
  perform public.team_validate_access(admin);

  delete from public.team_profile_presets
    where name in ('Collaborative agency (see all, edit own)','Isolated books (own records only)');
  update public.team_profile_presets set name='CSR',grants=csr,version=version+1,updated_at=now() where name='Account Service';
  update public.team_profile_presets set grants=producer,version=version+1,updated_at=now() where name='Producer';
  update public.team_profile_presets set grants=marketing,version=version+1,updated_at=now() where name='Marketing';
  insert into public.team_profile_presets(name,grants) values ('Producer',producer),('CSR',csr),('Marketing',marketing),
    ('Admin',admin),('Read-only reviewer',reviewer) on conflict do nothing;
end;
$$;

notify pgrst,'reload schema';
commit;
