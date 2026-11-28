-- Research/thesis files uploaded with a service request: private storage, scoped paths, signed URLs.
--
-- Replaces the earlier approach (public bucket, getPublicUrl, direct update of a file_url column that
-- no migration defined). Anyone holding a public URL could open a researcher's unpublished work.
--
-- Object paths: {auth.uid()}/{request_id}/{uuid}.{pdf|doc|docx}
-- Who can read: the researcher who owns the request, admins, and active staff assigned to an item
-- of that request. Files are opened through short-lived signed URLs. No overwrite or delete.

-- Private bucket. Storage enforces the 20 MiB limit and the MIME allow-list at upload.
-- If the bucket already exists (e.g. created by hand as public), this makes it private.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'research-files', 'research-files', false, 20971520,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

alter table crdc.service_requests
  add column research_file_path text
  check (research_file_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]{0,18}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|doc|docx)$');

comment on column crdc.service_requests.research_file_path is
  'Storage object path in the private research-files bucket. Set only through crdc.attach_research_file.';

-- Upload: own folder, own request, and only while the request has no file attached yet.
create or replace function private.crdc_research_file_upload_allowed(p_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_parts text[];
  v_request_id bigint;
begin
  if (select auth.uid()) is null
     or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]{0,18}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|doc|docx)$' then
    return false;
  end if;
  v_parts := storage.foldername(p_name);
  if coalesce(array_length(v_parts, 1), 0) <> 2 or v_parts[1] <> (select auth.uid())::text then
    return false;
  end if;
  begin
    v_request_id := v_parts[2]::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then
    return false;
  end;
  return exists (
    select 1 from crdc.service_requests sr
    where sr.request_id = v_request_id
      and sr.researcher_id = (select private.current_crdc_researcher_id())
      and sr.research_file_path is null
  );
end;
$$;

-- Read: the file currently attached to a request the caller owns, or is admin for, or is assigned to.
create or replace function private.crdc_research_file_can_read(p_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from crdc.service_requests sr
    where sr.research_file_path = p_name
      and (
        sr.researcher_id = (select private.current_crdc_researcher_id())
        or (select private.current_crdc_staff_role()) = 'admin'
        or exists (
          select 1 from crdc.request_items i
          where i.request_id = sr.request_id
            and i.assigned_staff_id = (select private.current_crdc_staff_id())
        )
      )
  )
$$;

revoke all on function private.crdc_research_file_upload_allowed(text) from public, anon;
revoke all on function private.crdc_research_file_can_read(text) from public, anon;
grant execute on function private.crdc_research_file_upload_allowed(text) to authenticated;
grant execute on function private.crdc_research_file_can_read(text) to authenticated;

drop policy if exists crdc_research_files_researcher_upload on storage.objects;
create policy crdc_research_files_researcher_upload
on storage.objects for insert to authenticated
with check (
  bucket_id = 'research-files'
  and (select private.crdc_research_file_upload_allowed(name))
);

drop policy if exists crdc_research_files_read on storage.objects;
create policy crdc_research_files_read
on storage.objects for select to authenticated
using (
  bucket_id = 'research-files'
  and (select private.crdc_research_file_can_read(name))
);

-- There are intentionally no UPDATE or DELETE policies for this bucket.

-- Attach an uploaded file to the caller's own request. The only write path for research_file_path.
create or replace function crdc.attach_research_file(p_request_id bigint, p_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_researcher uuid := (select private.current_crdc_researcher_id());
begin
  if v_researcher is null then
    raise exception 'Researcher profile required' using errcode = '42501';
  end if;
  if p_path is null or p_path !~ ('^' || (select auth.uid())::text || '/' || p_request_id::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|doc|docx)$') then
    raise exception 'Invalid research file path' using errcode = '22023';
  end if;
  perform 1 from crdc.service_requests sr
  where sr.request_id = p_request_id and sr.researcher_id = v_researcher
  for update;
  if not found then
    raise exception 'Service request not found' using errcode = 'P0002';
  end if;
  -- The path is inside the caller's own folder (checked above), which the upload policy enforces.
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'research-files' and o.name = p_path
      and o.metadata->>'mimetype' in ('application/pdf', 'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      and (o.metadata->>'size') ~ '^[0-9]+$'
      and (o.metadata->>'size')::bigint between 1 and 20971520
  ) then
    raise exception 'Research file is missing or has an unsupported type or size' using errcode = '23514';
  end if;
  update crdc.service_requests
  set research_file_path = p_path
  where request_id = p_request_id and research_file_path is null;
  if not found then
    raise exception 'A research file is already attached to this request' using errcode = '23505';
  end if;
end;
$$;

revoke all on function crdc.attach_research_file(bigint, text) from public, anon;
grant execute on function crdc.attach_research_file(bigint, text) to authenticated;
