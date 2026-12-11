begin;

-- Two visibility presets for Team access. Presets are copied into invitations or
-- applied to a member from the member editor, which re-validates and audits the
-- change; nothing here changes an existing member's access.
do $$
declare
  collaborative jsonb := '{
    "dashboard.view":"assigned",
    "accounts.view":"agency","accounts.edit":"assigned",
    "leads.view":"agency","leads.edit":"assigned",
    "policies.view":"agency","policies.edit":"assigned",
    "documents.view":"agency","documents.edit":"assigned",
    "messages.view":"assigned","messages.send":"assigned",
    "tasks.view":"assigned","tasks.edit":"assigned",
    "calendar.view":"assigned","calendar.edit":"assigned"
  }';
  isolated jsonb := '{
    "dashboard.view":"assigned",
    "accounts.view":"assigned","accounts.edit":"assigned",
    "leads.view":"assigned","leads.edit":"assigned",
    "policies.view":"assigned","policies.edit":"assigned",
    "documents.view":"assigned","documents.edit":"assigned",
    "messages.view":"assigned","messages.send":"assigned",
    "tasks.view":"assigned","tasks.edit":"assigned",
    "calendar.view":"assigned","calendar.edit":"assigned"
  }';
begin
  perform public.team_validate_access(collaborative);
  perform public.team_validate_access(isolated);
  insert into public.team_profile_presets(name,grants)
    values ('Collaborative agency (see all, edit own)',collaborative),('Isolated books (own records only)',isolated)
    on conflict do nothing;
end;
$$;

notify pgrst,'reload schema';
commit;
