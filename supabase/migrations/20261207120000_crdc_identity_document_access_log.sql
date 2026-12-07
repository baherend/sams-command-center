-- Append-only log of admin actions on identity documents (view, approve, reject).
-- No foreign keys on purpose: the log must survive if a document or researcher row is deleted.

create table if not exists crdc.identity_document_access_log (
  log_id uuid primary key default gen_random_uuid(),
  document_id uuid not null,
  researcher_id uuid not null,
  staff_id uuid not null,
  acted_by uuid not null,
  action text not null check (action in ('view', 'approve', 'reject')),
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists identity_document_access_log_doc_idx
  on crdc.identity_document_access_log (document_id, created_at desc);

alter table crdc.identity_document_access_log enable row level security;

revoke all on table crdc.identity_document_access_log from public, anon, authenticated;
grant all on table crdc.identity_document_access_log to service_role;

drop policy if exists identity_document_access_log_admin_read on crdc.identity_document_access_log;
create policy identity_document_access_log_admin_read
on crdc.identity_document_access_log for select to authenticated
using ((select private.current_crdc_staff_role()) is not distinct from 'admin');

grant select on table crdc.identity_document_access_log to authenticated;
