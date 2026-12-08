-- register-researcher runs as service_role: it inserts the researcher row (encrypted identity, blind index, masked values)
-- and reads back the profile columns it returns to the client. Grant only those columns.
-- (select on researcher_id already comes from 20261207150000.)

grant insert (researcher_id, auth_user_id, full_name, applicant_type, nationality, national_id, passport_no, national_id_enc, national_id_blind_index, national_id_masked, passport_no_enc, passport_no_blind_index, passport_no_masked, degree_id, specialty, email) on table crdc.researchers to service_role;
grant select (full_name, applicant_type, email, degree_id, specialty, nationality, national_id_masked, passport_no_masked, created_at) on table crdc.researchers to service_role;
