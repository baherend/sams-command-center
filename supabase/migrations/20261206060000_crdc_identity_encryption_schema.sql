-- Phase 2: Encrypted identity storage, blind-index uniqueness, masked display columns,
-- and append-only audit trail for full identity reveals.

alter table crdc.researchers
  add column if not exists national_id_enc text,
  add column if not exists passport_no_enc text,
  add column if not exists national_id_blind_index text,
  add column if not exists passport_no_blind_index text,
  add column if not exists national_id_masked text,
  add column if not exists passport_no_masked text;

-- Unique blind indexes prevent duplicate identities without storing plaintext
create unique index if not exists idx_researchers_national_id_blind
  on crdc.researchers (national_id_blind_index)
  where national_id_blind_index is not null;

create unique index if not exists idx_researchers_passport_blind
  on crdc.researchers (passport_no_blind_index)
  where passport_no_blind_index is not null;

-- Relax the original plaintext-only check so encrypted-only rows are valid during dual-write migration
do $$
declare
  c_name text;
begin
  select conname into c_name
  from pg_constraint
  where conrelid = 'crdc.researchers'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%applicant_type = ''egyptian''%national_id is not null%';
  if c_name is not null then
    execute format('alter table crdc.researchers drop constraint %I', c_name);
  end if;
end $$;

alter table crdc.researchers
  add constraint researchers_identity_present_check check (
    (applicant_type = 'egyptian' and (national_id is not null or national_id_enc is not null))
    or
    (applicant_type = 'foreign' and nationality is not null and (passport_no is not null or passport_no_enc is not null))
  );

-- Column-level least privilege: never expose ciphertext or blind indexes to browser clients
revoke select (national_id_enc, passport_no_enc, national_id_blind_index, passport_no_blind_index)
  on table crdc.researchers from anon, authenticated;

-- Append-only audit log for admin full-identity reveals
create table if not exists crdc.identity_reveal_log (
  reveal_id      bigserial primary key,
  researcher_id  uuid not null references crdc.researchers(researcher_id) on delete restrict,
  revealed_by    uuid not null references auth.users(id) on delete restrict,
  staff_id       uuid not null references crdc.staff_users(staff_id) on delete restrict,
  field_name     text not null check (field_name in ('national_id', 'passport_no')),
  reason         text not null check (char_length(trim(reason)) between 5 and 500),
  ip_address     text,
  user_agent     text,
  created_at     timestamptz not null default now()
);

alter table crdc.identity_reveal_log enable row level security;

-- Strictly append-only: no update or delete for anyone, no direct insert from clients
revoke all on table crdc.identity_reveal_log from public, anon, authenticated;
grant select on table crdc.identity_reveal_log to authenticated;

drop policy if exists identity_reveal_log_admin_read on crdc.identity_reveal_log;
create policy identity_reveal_log_admin_read on crdc.identity_reveal_log
  for select to authenticated
  using (
    exists (
      select 1 from crdc.staff_users su
      where su.auth_user_id = (select auth.uid())
        and su.role = 'admin'
        and su.is_active = true
    )
  );

-- Rate-limiting bucket table for sensitive Edge Function endpoints (Zero-Budget Postgres backend)
create table if not exists crdc.rate_limit_buckets (
  bucket_key   text primary key,
  hits         integer not null default 1,
  window_start timestamptz not null default now()
);

alter table crdc.rate_limit_buckets enable row level security;
revoke all on table crdc.rate_limit_buckets from public, anon, authenticated;

create or replace function private.check_rate_limit(
  p_bucket_key text,
  p_max_hits integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security definer
set search_path = crdc, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_hits integer;
  v_start timestamptz;
begin
  select hits, window_start into v_hits, v_start
  from crdc.rate_limit_buckets
  where bucket_key = p_bucket_key
  for update;

  if not found or v_start + make_interval(secs => p_window_seconds) <= v_now then
    insert into crdc.rate_limit_buckets (bucket_key, hits, window_start)
    values (p_bucket_key, 1, v_now)
    on conflict (bucket_key) do update
      set hits = 1, window_start = v_now;
    return true;
  end if;

  if v_hits >= p_max_hits then
    return false;
  end if;

  update crdc.rate_limit_buckets
  set hits = hits + 1
  where bucket_key = p_bucket_key;

  return true;
end;
$$;

revoke all on function private.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function private.check_rate_limit(text, integer, integer) to service_role;