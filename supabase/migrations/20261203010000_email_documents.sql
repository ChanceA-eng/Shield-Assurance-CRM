begin;

-- Signature PDFs must open for email recipients without signing in. Only upload public material here.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('email-documents','email-documents',true,4194304,array['application/pdf'])
on conflict (id) do nothing;

create policy email_documents_service_only on storage.objects as restrictive
for all to anon,authenticated
using(bucket_id<>'email-documents') with check(bucket_id<>'email-documents');

commit;
