-- Reconcile hand-made database objects with the migrations (drift found 2026-12-02).
-- 1) Legacy file_url update path: replaced by private research files (20261128210000).
--    The column stays (no data loss); only the ability to update it from the client is removed.
-- 2) crdc.prevent_duplicate_recent_request existed only in the live database; it is tracked here.

drop policy if exists "Researchers can update own request file_url" on crdc.service_requests;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'crdc' and table_name = 'service_requests' and column_name = 'file_url'
  ) then
    revoke update (file_url) on crdc.service_requests from anon, authenticated;
  end if;
end $$;

create or replace function crdc.prevent_duplicate_recent_request()
returns trigger
language plpgsql
as $function$
begin
  if exists (
    select 1
    from crdc.service_requests
    where researcher_id = new.researcher_id
      and work_type = new.work_type
      and lower(trim(work_title)) = lower(trim(new.work_title))
      and created_at >= now() - interval '5 minutes'
  ) then
    raise exception 'تم تسجيل طلب بنفس العنوان منذ أقل من 5 دقائق. يرجى مراجعة صفحة طلباتي.';
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_prevent_duplicate_recent_request on crdc.service_requests;
create trigger trg_prevent_duplicate_recent_request
  before insert on crdc.service_requests
  for each row execute function crdc.prevent_duplicate_recent_request();