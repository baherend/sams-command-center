-- Researcher identity hardening, step 1 of the national ID / passport security work.
--  1. identity_verified_at can be set only by the server (or an admin) at registration.
--  2. National IDs and passport numbers are normalised in the database: Arabic-Indic and
--     Persian digits become 0-9, spaces and invisible direction marks are removed, passports
--     are upper-cased. The same rule runs in the form and later in the Edge Function.
--  3. Changes to sensitive researcher columns are audited WITHOUT storing the values.

-- 1) registration cannot self-verify the identity
create or replace function private.guard_researcher_identity_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.identity_verified_at is not null
     and coalesce((select auth.role()), '') <> 'service_role'
     and (select private.current_crdc_staff_role()) is distinct from 'admin' then
    raise exception 'Identity verification is recorded by the server only' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_researcher_identity_insert() from public, anon, authenticated;

drop trigger if exists researchers_guard_identity_insert on crdc.researchers;
create trigger researchers_guard_identity_insert
  before insert on crdc.researchers
  for each row execute function private.guard_researcher_identity_insert();

-- 2) normalisation of national ID and passport number
create or replace function private.trg_researcher_normalize_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_arabic constant text := '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
  v_latin  constant text := '01234567890123456789';
  v_junk   constant text := '[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]';
begin
  if new.national_id is not null then
    new.national_id := regexp_replace(translate(new.national_id, v_arabic, v_latin), v_junk, '', 'g');
  end if;
  if new.passport_no is not null then
    new.passport_no := upper(regexp_replace(translate(new.passport_no, v_arabic, v_latin), v_junk, '', 'g'));
  end if;
  return new;
end;
$$;

-- 3) audit of sensitive researcher changes, with the identity values redacted
alter table crdc.audit_log drop constraint audit_log_table_name_check;
alter table crdc.audit_log add constraint audit_log_table_name_check
  check (table_name = any (array['payments','request_items','staff_users','publication_submissions','researchers']));

create or replace function private.audit_researcher_identity_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plain    constant text[] := array['auth_user_id','applicant_type','nationality','identity_verified_at'];
  v_redacted constant text[] := array['national_id','passport_no','email'];
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb;
  v_old_safe jsonb := '{}'::jsonb;
  v_new_safe jsonb := '{}'::jsonb;
  v_columns text[] := array[]::text[];
  v_key text;
begin
  if TG_OP = 'DELETE' then
    insert into crdc.audit_log (actor_auth_user_id, table_name, row_key, action, changed_columns, old_values, new_values)
    values (auth.uid(), 'researchers', OLD.researcher_id::text, 'DELETE', array['researcher'], '{}'::jsonb, null);
    return OLD;
  end if;

  v_new := to_jsonb(NEW);
  foreach v_key in array v_plain loop
    if v_old->v_key is distinct from v_new->v_key then
      v_columns := array_append(v_columns, v_key);
      v_old_safe := v_old_safe || jsonb_build_object(v_key, v_old->v_key);
      v_new_safe := v_new_safe || jsonb_build_object(v_key, v_new->v_key);
    end if;
  end loop;
  foreach v_key in array v_redacted loop
    if v_old->v_key is distinct from v_new->v_key then
      v_columns := array_append(v_columns, v_key);
      v_old_safe := v_old_safe || jsonb_build_object(v_key, '[redacted]');
      v_new_safe := v_new_safe || jsonb_build_object(v_key, '[redacted]');
    end if;
  end loop;

  if cardinality(v_columns) > 0 then
    insert into crdc.audit_log (actor_auth_user_id, table_name, row_key, action, changed_columns, old_values, new_values)
    values (auth.uid(), 'researchers', NEW.researcher_id::text, 'UPDATE', v_columns, v_old_safe, v_new_safe);
  end if;
  return NEW;
end;
$$;
revoke all on function private.audit_researcher_identity_change() from public, anon, authenticated;

drop trigger if exists researchers_audit_log on crdc.researchers;
create trigger researchers_audit_log
  after update or delete on crdc.researchers
  for each row execute function private.audit_researcher_identity_change();
