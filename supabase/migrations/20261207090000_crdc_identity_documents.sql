-- Identity document upload for researcher verification (admin review, zero cost).
-- Researchers upload front/back images; only Edge Functions (service_role) review, open and purge them.

create table if not exists crdc.identity_documents (
  document_id uuid primary key default gen_random_uuid(),
  researcher_id uuid not null references crdc.researchers (researcher_id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  front_path text not null,
  back_path text not null,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  reject_reason text,
  purged_at timestamptz
);

create unique index if not exists identity_documents_one_pending
  on crdc.identity_documents (researcher_id) where status = 'pending';

alter table crdc.identity_documents enable row level security;

revoke all on table crdc.identity_documents from public, anon, authenticated;
grant select on table crdc.identity_documents to authenticated;
grant insert (document_id, researcher_id, front_path, back_path) on table crdc.identity_documents to authenticated;
grant all on table crdc.identity_documents to service_role;

drop policy if exists identity_documents_owner_insert on crdc.identity_documents;
create policy identity_documents_owner_insert
on crdc.identity_documents for insert to authenticated
with check (
  status = 'pending'
  and reviewed_at is null
  and researcher_id in (
    select r.researcher_id from crdc.researchers r where r.auth_user_id = (select auth.uid())
  )
  and front_path ~ ('^' || (select auth.uid())::text || '/' || document_id::text || '/front\.(jpg|png)$')
  and back_path ~ ('^' || (select auth.uid())::text || '/' || document_id::text || '/back\.(jpg|png)$')
);

drop policy if exists identity_documents_owner_read on crdc.identity_documents;
create policy identity_documents_owner_read
on crdc.identity_documents for select to authenticated
using (
  researcher_id in (
    select r.researcher_id from crdc.researchers r where r.auth_user_id = (select auth.uid())
  )
);

drop policy if exists identity_documents_admin_read on crdc.identity_documents;
create policy identity_documents_admin_read
on crdc.identity_documents for select to authenticated
using ((select private.current_crdc_staff_role()) is not distinct from 'admin');

-- Private bucket: 5 MiB, JPEG/PNG only. Paths are {auth.uid()}/{document_id}/{front|back}.{jpg|png}
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'identity-documents', 'identity-documents', false, 5242880,
  array['image/jpeg', 'image/png']::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.crdc_identity_doc_upload_allowed(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(front|back)\.(jpg|png)$'
    and split_part(p_name, '/', 1) = (select auth.uid())::text
    and exists (
      select 1
      from crdc.identity_documents d
      join crdc.researchers r on r.researcher_id = d.researcher_id
      where d.document_id::text = split_part(p_name, '/', 2)
        and r.auth_user_id = (select auth.uid())
        and d.status = 'pending'
        and d.purged_at is null
    );
$$;
revoke all on function private.crdc_identity_doc_upload_allowed(text) from public, anon;
grant execute on function private.crdc_identity_doc_upload_allowed(text) to authenticated;

drop policy if exists crdc_identity_documents_upload on storage.objects;
create policy crdc_identity_documents_upload
on storage.objects for insert to authenticated
with check (
  bucket_id = 'identity-documents'
  and (select private.crdc_identity_doc_upload_allowed(name))
);

-- Intentionally no SELECT, UPDATE or DELETE policies on this bucket: review, viewing and purging
-- go through Edge Functions using service_role.
