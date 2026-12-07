-- Column-level lock on crdc.researchers: authenticated had table-wide SELECT, so the earlier
-- column revoke had no effect and researchers could read ciphertext and blind indexes of their own row.
-- Drop the table-wide grant and re-grant explicit columns, leaving out *_enc and *_blind_index.
-- Plaintext national_id/passport_no stay readable until the frontend moves to the masked columns.
-- Note: columns added to this table later are NOT readable by authenticated until granted here.

revoke select on table crdc.researchers from anon, authenticated;

grant select (researcher_id, auth_user_id, full_name, applicant_type, nationality, national_id, passport_no, degree_id, specialty, email, created_at, identity_verified_at, national_id_masked, passport_no_masked) on table crdc.researchers to authenticated;
