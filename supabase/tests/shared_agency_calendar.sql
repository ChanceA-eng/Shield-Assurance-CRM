begin;
do $test$
declare
  owner_id uuid:=gen_random_uuid(); editor_id uuid:=gen_random_uuid(); event_id uuid:=gen_random_uuid();
  saved jsonb; owner_color text;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'calendar-owner-'||owner_id||'@example.invalid',now()),
    (editor_id,'calendar-editor-'||editor_id||'@example.invalid',now());
  insert into agency_members(user_id,email,role)
    select id,email,'agent' from auth.users where id in (owner_id,editor_id);
  saved:=save_calendar_event(event_id,jsonb_build_object('subject','Synthetic calendar check',
    'event_date','2036-01-15','event_time','10:00'),true,'QA owner',owner_id);
  if not exists(select 1 from team_calendar_events(editor_id) where id=event_id) then
    raise exception 'Shared calendar visibility failed';
  end if;
  begin
    perform save_calendar_event(event_id,'{"event_time":"11:00","expected_revision":0}',false,'QA covering agent',editor_id);
    raise exception 'An unnoted edit was accepted';
  exception when sqlstate '22023' then null; end;
  saved:=save_calendar_event(event_id,'{"event_time":"11:00","expected_revision":0,"change_note":"Client requested reschedule."}',false,'QA covering agent',editor_id);
  if saved->>'user_id'<>owner_id::text or (saved->>'revision')::int<>1 then
    raise exception 'Original ownership or version was not retained';
  end if;
  if not exists(select 1 from calendar_change_history(editor_id,event_id)
    where actor_name='QA covering agent' and note='Client requested reschedule.') then
    raise exception 'Actual editor and note were not recorded';
  end if;
  begin
    perform save_calendar_event(event_id,'{"event_time":"12:00","expected_revision":0,"change_note":"Stale attempt."}',false,'QA owner',owner_id);
    raise exception 'A stale edit was accepted';
  exception when sqlstate 'PT409' then null; end;
  perform calendar_team(editor_id);
  select color into owner_color from calendar_member_preferences where user_id=owner_id;
  begin
    perform set_calendar_color(editor_id,owner_color);
    raise exception 'Duplicate agent colors were accepted';
  exception when sqlstate 'PT409' then null; end;
  saved:=save_calendar_event(event_id,'{"status":"cancelled","expected_revision":1,"change_note":"Client cancelled."}',false,'QA covering agent',editor_id);
  if saved->>'status'<>'cancelled' or saved->>'user_id'<>owner_id::text then
    raise exception 'Cancellation changed the original owner';
  end if;
  delete from agency_members where user_id=editor_id;
  if exists(select 1 from calendar_member_preferences where user_id=editor_id) then
    raise exception 'Deleted member preferences were retained';
  end if;
end
$test$;
rollback;
