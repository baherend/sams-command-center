-- Consultation requests from organizations (the center's consulting activity).
--
-- Organizations (ministries, companies, non-profits, universities) are not researchers: they have
-- no account and no fee schedule. A visitor submits one request through the public schema; admins
-- follow it up (new -> contacted -> proposal sent -> won / lost / closed). Pricing, contracts and
-- payment stay outside the portal.
--
-- Security
--  * The table lives in crdc (no anon access). Visitors reach it only through
--    crdc_public.submit_consultation_request(), which validates every field and writes one row.
--  * Spam controls: a hidden honeypot field (bots fill it; the call then succeeds without writing),
--    at most 3 requests per contact email per 24 hours, and at most 100 requests per hour overall.
--  * Only active admins read the table (RLS) or change it (crdc.update_consultation_request).
--  * Contact details are personal data: they are not copied to the audit log and are visible to
--    admins only.

create table if not exists crdc.consultation_requests (
  consultation_id bigint generated always as identity primary key,
  org_name        text not null check (char_length(org_name) between 2 and 200),
  sector          text not null check (sector in ('government', 'private', 'nonprofit', 'education', 'other')),
  employee_band   text not null check (employee_band in ('lt50', '50_249', '250_999', '1000_plus')),
  areas           text[] not null check (
                    cardinality(areas) between 1 and 5
                    and areas <@ array['organizational', 'hr', 'finance', 'digital', 'quality']::text[]),
  need_description text not null check (char_length(need_description) between 20 and 2000),
  contact_name    text not null check (char_length(contact_name) between 2 and 120),
  contact_role    text check (contact_role is null or char_length(contact_role) between 2 and 120),
  contact_email   text not null check (char_length(contact_email) <= 254
                    and contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$'),
  contact_phone   text check (contact_phone is null or contact_phone ~ '^\+?[0-9]{7,15}$'),
  consent_at      timestamptz not null,
  status          text not null default 'new'
                    check (status in ('new', 'contacted', 'proposal_sent', 'won', 'lost', 'closed')),
  staff_notes     text check (staff_notes is null or char_length(staff_notes) <= 2000),
  updated_by      uuid references crdc.staff_users(staff_id),
  status_changed_at timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

create index if not exists consultation_requests_status_created_idx
  on crdc.consultation_requests (status, created_at desc, consultation_id desc);
create index if not exists consultation_requests_email_created_idx
  on crdc.consultation_requests (contact_email, created_at desc);

comment on table crdc.consultation_requests is
  'Consultation requests from organizations. Written by crdc_public.submit_consultation_request (visitors) and crdc.update_consultation_request (admins). Admin-only reads.';

alter table crdc.consultation_requests enable row level security;

revoke all on crdc.consultation_requests from public, anon, authenticated;
grant select on crdc.consultation_requests to authenticated;
grant select on crdc.consultation_requests to service_role;

drop policy if exists crdc_consultation_requests_admin_read on crdc.consultation_requests;
create policy crdc_consultation_requests_admin_read
on crdc.consultation_requests for select to authenticated
using ((select private.current_crdc_staff_role()) = 'admin');

-- Visitors: one validated request. Returns {"ok": true}; never echoes stored data or ids.
create or replace function crdc_public.submit_consultation_request(
  p_org_name text,
  p_sector text,
  p_employee_band text,
  p_areas text[],
  p_need_description text,
  p_contact_name text,
  p_contact_role text,
  p_contact_email text,
  p_contact_phone text,
  p_consent boolean,
  p_website text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_contact_email, '')));
  v_phone text := nullif(regexp_replace(coalesce(p_contact_phone, ''), '[\s\-()]', '', 'g'), '');
  v_role  text := nullif(btrim(coalesce(p_contact_role, '')), '');
begin
  -- Honeypot: the form hides this field from people; a filled value means an automated submission.
  if nullif(btrim(coalesce(p_website, '')), '') is not null then
    return jsonb_build_object('ok', true);
  end if;
  if p_consent is not true then
    raise exception 'Consent is required to contact you' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_org_name, ''))) not between 2 and 200
     or char_length(btrim(coalesce(p_contact_name, ''))) not between 2 and 120
     or char_length(btrim(coalesce(p_need_description, ''))) not between 20 and 2000
     or (v_role is not null and char_length(v_role) not between 2 and 120) then
    raise exception 'Invalid consultation request fields' using errcode = '22023';
  end if;
  if p_sector is null or p_sector not in ('government', 'private', 'nonprofit', 'education', 'other')
     or p_employee_band is null or p_employee_band not in ('lt50', '50_249', '250_999', '1000_plus')
     or p_areas is null or cardinality(p_areas) not between 1 and 5
     or not (p_areas <@ array['organizational', 'hr', 'finance', 'digital', 'quality']::text[]) then
    raise exception 'Invalid consultation request fields' using errcode = '22023';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' then
    raise exception 'Invalid contact email' using errcode = '22023';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9]{7,15}$' then
    raise exception 'Invalid contact phone' using errcode = '22023';
  end if;

  -- Rate limits. The advisory lock serialises submissions for the same email so two parallel
  -- calls cannot both pass the per-email count.
  perform pg_advisory_xact_lock(hashtext('crdc.consultation:' || v_email));
  if (select count(*) from crdc.consultation_requests
      where contact_email = v_email and created_at > now() - interval '24 hours') >= 3 then
    raise exception 'Too many consultation requests from this email' using errcode = '54000';
  end if;
  if (select count(*) from crdc.consultation_requests where created_at > now() - interval '1 hour') >= 100 then
    raise exception 'Consultation requests are temporarily limited' using errcode = '54000';
  end if;

  insert into crdc.consultation_requests
    (org_name, sector, employee_band, areas, need_description, contact_name, contact_role,
     contact_email, contact_phone, consent_at)
  values
    (btrim(p_org_name), p_sector, p_employee_band,
     (select array_agg(distinct a order by a) from unnest(p_areas) a),
     btrim(p_need_description), btrim(p_contact_name), v_role, v_email, v_phone, now());

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function crdc_public.submit_consultation_request(text, text, text, text[], text, text, text, text, text, boolean, text) from public;
grant execute on function crdc_public.submit_consultation_request(text, text, text, text[], text, text, text, text, text, boolean, text) to anon, authenticated;

-- Admins: move a request along and keep internal notes.
create or replace function crdc.update_consultation_request(p_consultation_id bigint, p_status text, p_staff_notes text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff uuid := (select private.current_crdc_staff_id());
  v_notes text := nullif(btrim(coalesce(p_staff_notes, '')), '');
begin
  if (select private.current_crdc_staff_role()) is distinct from 'admin' or v_staff is null then
    raise exception 'Admin role required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('new', 'contacted', 'proposal_sent', 'won', 'lost', 'closed') then
    raise exception 'Invalid consultation status' using errcode = '22023';
  end if;
  if v_notes is not null and char_length(v_notes) > 2000 then
    raise exception 'Staff notes are too long' using errcode = '22023';
  end if;
  update crdc.consultation_requests
  set status_changed_at = case when status is distinct from p_status then now() else status_changed_at end,
      status = p_status,
      staff_notes = v_notes,
      updated_by = v_staff
  where consultation_id = p_consultation_id;
  if not found then
    raise exception 'Consultation request not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function crdc.update_consultation_request(bigint, text, text) from public, anon;
grant execute on function crdc.update_consultation_request(bigint, text, text) to authenticated;
