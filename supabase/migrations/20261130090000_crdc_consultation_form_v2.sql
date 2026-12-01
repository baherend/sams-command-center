-- Consultation request form, version 2: shorter and phone-first.
--
-- Why: the first form asked for 11 fields. Lead forms convert best with few required fields, and
-- the center's clients (often government bodies) are usually reached by phone.
--
-- Changes
--  * Required: organization, areas, need, contact name, phone, email.
--  * Optional: sector and employee band (now nullable). The job title is no longer collected; the
--    column stays for existing rows.
--  * The phone requirement is enforced by the submit function, not a column constraint, so rows
--    stored by the first form stay valid.
--  * Areas may be 'unsure' (on its own) for organizations that cannot name the area yet.
--  * The signature is unchanged except that sector and employee band may be NULL, so the browser
--    call keeps working; the old p_contact_role argument is accepted and ignored.

alter table crdc.consultation_requests alter column sector drop not null;
alter table crdc.consultation_requests alter column employee_band drop not null;
alter table crdc.consultation_requests drop constraint if exists consultation_requests_areas_check;
alter table crdc.consultation_requests add constraint consultation_requests_areas_check check (
  cardinality(areas) between 1 and 5
  and areas <@ array['organizational', 'hr', 'finance', 'digital', 'quality', 'unsure']::text[]
  and (not ('unsure' = any(areas)) or cardinality(areas) = 1));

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
  v_sector text := nullif(btrim(coalesce(p_sector, '')), '');
  v_band text := nullif(btrim(coalesce(p_employee_band, '')), '');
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
     or char_length(btrim(coalesce(p_need_description, ''))) not between 20 and 2000 then
    raise exception 'Invalid consultation request fields' using errcode = '22023';
  end if;
  if (v_sector is not null and v_sector not in ('government', 'private', 'nonprofit', 'education', 'other'))
     or (v_band is not null and v_band not in ('lt50', '50_249', '250_999', '1000_plus'))
     or p_areas is null or cardinality(p_areas) not between 1 and 5
     or not (p_areas <@ array['organizational', 'hr', 'finance', 'digital', 'quality', 'unsure']::text[])
     or ('unsure' = any(p_areas) and cardinality(array(select distinct a from unnest(p_areas) a)) > 1) then
    raise exception 'Invalid consultation request fields' using errcode = '22023';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' then
    raise exception 'Invalid contact email' using errcode = '22023';
  end if;
  if v_phone is null or v_phone !~ '^\+?[0-9]{7,15}$' then
    raise exception 'Invalid contact phone' using errcode = '22023';
  end if;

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
    (btrim(p_org_name), v_sector, v_band,
     (select array_agg(distinct a order by a) from unnest(p_areas) a),
     btrim(p_need_description), btrim(p_contact_name), null, v_email, v_phone, now());

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function crdc_public.submit_consultation_request(text, text, text, text[], text, text, text, text, text, boolean, text) from public;
grant execute on function crdc_public.submit_consultation_request(text, text, text, text[], text, text, text, text, text, boolean, text) to anon, authenticated;
