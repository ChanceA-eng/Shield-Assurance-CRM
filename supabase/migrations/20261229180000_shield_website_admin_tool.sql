begin;

insert into public.carrier_platforms (
  name, slug, aliases, audience, category, portal_url, description, active,
  default_pinned, sort_order, created_by, updated_by
)
select
  'Website admin',
  'shield-assurance-website-admin',
  array['Shield Assurance website admin', 'Website administration'],
  'managers',
  'internal',
  'https://www.shield-assurance.com/admin/',
  'Manage Shield Assurance website leads and website content.',
  true,
  true,
  0,
  owner.user_id,
  owner.user_id
from public.agency_members owner
where owner.active and owner.role = 'owner'
order by owner.user_id
limit 1
on conflict (slug) do nothing;

commit;
