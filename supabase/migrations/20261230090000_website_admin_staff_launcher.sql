-- Every agent sees the website admin launcher; the website's own team access decides what each person can open.
update public.carrier_platforms
set audience = 'staff', updated_at = now()
where slug = 'shield-assurance-website-admin' and audience = 'managers';
