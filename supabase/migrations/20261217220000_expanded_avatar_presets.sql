begin;

alter table public.agency_members drop constraint agency_members_avatar_check;
alter table public.agency_members add constraint agency_members_avatar_check check (
  (avatar_kind is null and avatar_value is null)
  or (avatar_kind = 'preset' and avatar_value ~ '^preset-([1-9]|[1-6][0-9]|7[0-7])$')
  or (avatar_kind = 'upload' and length(avatar_value) <= 70000 and avatar_value ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'));

notify pgrst, 'reload schema';
commit;
