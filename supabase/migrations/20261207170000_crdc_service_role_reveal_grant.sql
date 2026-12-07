-- reveal-researcher-identity runs as service_role and reads the plaintext and encrypted identity columns.
-- Grant only the columns that function selects; no other column and no write access.

grant select (researcher_id, national_id, national_id_enc, passport_no, passport_no_enc) on table crdc.researchers to service_role;
