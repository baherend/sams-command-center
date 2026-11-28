-- Revised research files: a researcher whose request is in REVISIONS can send a new version.
--
-- Until now a request could hold exactly one file (service_requests.research_file_path), fixed at
-- creation, while the revisions email and the portal both asked the researcher to send a revised
-- version. Revised versions are stored here; the original stays in research_file_path.
--
-- Same bucket, same path shape ({auth.uid()}/{request_id}/{uuid}.{pdf|doc|docx}), same readers
-- (the owner, admins, and active staff assigned to an item of the request). Append-only: no update
-- or delete path, so staff always see every version in order. Uploading a version does not change
-- any item status; the assigned staff member still decides when work resumes.

create table if not exists crdc.research_file_versions (
  version_id   bigint generated always as identity primary key,
  request_id   bigint not null references crdc.service_requests(request_id) on delete cascade,
  version_no   integer not null check (version_no between 2 and 21),
  storage_path text not null unique
    check (storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]{0,18}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|doc|docx)$'),
  uploaded_at  timestamptz not null default now(),
  unique (request_id, version_no)
);

comment on table crdc.research_file_versions is
  'Revised research files sent while a request is in REVISIONS. Version 1 is service_requests.research_file_path. Written only by crdc.submit_revised_research_file.';

alter table crdc.research_file_versions enable row level security;

revoke all on crdc.research_file_versions from public, anon, authenticated;
grant select on crdc.research_file_versions to authenticated;
grant select on crdc.research_file_versions to service_role;

-- Same readers as the request's own file.
create or replace function private.crdc_can_read_request_files(p_request_id bigint)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from crdc.service_requests sr
    where sr.request_id = p_request_id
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

revoke all on function private.crdc_can_read_request_files(bigint) from public, anon;
grant execute on function private.crdc_can_read_request_files(bigint) to authenticated;

drop policy if exists crdc_research_file_versions_read on crdc.research_file_versions;
create policy crdc_research_file_versions_read
on crdc.research_file_versions for select to authenticated
using ((select private.crdc_can_read_request_files(request_id)));

-- Upload: the original while none is attached (unchanged), or a revision while an item of the
-- request is in REVISIONS. At most 25 objects per request folder, so uploads that are never
-- attached cannot grow without bound.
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
  if (select count(*) from storage.objects o
      where o.bucket_id = 'research-files'
        and o.name like v_parts[1] || '/' || v_parts[2] || '/%') >= 25 then
    return false;
  end if;
  return exists (
    select 1 from crdc.service_requests sr
    where sr.request_id = v_request_id
      and sr.researcher_id = (select private.current_crdc_researcher_id())
      and (
        sr.research_file_path is null
        or exists (
          select 1 from crdc.request_items i
          join crdc.request_statuses s on s.status_id = i.status_id
          where i.request_id = sr.request_id and s.code = 'REVISIONS'
        )
      )
  );
end;
$$;

-- Read: the original file or any revised version, for the same readers.
create or replace function private.crdc_research_file_can_read(p_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from crdc.service_requests sr
    where sr.research_file_path = p_name
      and (select private.crdc_can_read_request_files(sr.request_id))
  ) or exists (
    select 1 from crdc.research_file_versions v
    where v.storage_path = p_name
      and (select private.crdc_can_read_request_files(v.request_id))
  )
$$;

-- Record an uploaded revised version. The only write path for research_file_versions.
create or replace function crdc.submit_revised_research_file(p_request_id bigint, p_path text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_researcher uuid := (select private.current_crdc_researcher_id());
  v_version integer;
begin
  if v_researcher is null then
    raise exception 'Researcher profile required' using errcode = '42501';
  end if;
  if p_path is null or p_path !~ ('^' || (select auth.uid())::text || '/' || p_request_id::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|doc|docx)$') then
    raise exception 'Invalid research file path' using errcode = '22023';
  end if;
  -- Lock the request so two uploads at once cannot take the same version number.
  perform 1 from crdc.service_requests sr
  where sr.request_id = p_request_id and sr.researcher_id = v_researcher
  for update;
  if not found then
    raise exception 'Service request not found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from crdc.request_items i
    join crdc.request_statuses s on s.status_id = i.status_id
    where i.request_id = p_request_id and s.code = 'REVISIONS'
  ) then
    raise exception 'Revised files can be sent only while revisions are requested' using errcode = '55000';
  end if;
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
  if exists (select 1 from crdc.service_requests where request_id = p_request_id and research_file_path = p_path)
     or exists (select 1 from crdc.research_file_versions where storage_path = p_path) then
    raise exception 'This file is already recorded for the request' using errcode = '23505';
  end if;
  select coalesce(max(version_no), 1) + 1 into v_version
  from crdc.research_file_versions where request_id = p_request_id;
  if v_version > 21 then
    raise exception 'Too many revised versions for this request' using errcode = '54000';
  end if;
  insert into crdc.research_file_versions (request_id, version_no, storage_path)
  values (p_request_id, v_version, p_path);
  return v_version;
end;
$$;

revoke all on function crdc.submit_revised_research_file(bigint, text) from public, anon;
grant execute on function crdc.submit_revised_research_file(bigint, text) to authenticated;
