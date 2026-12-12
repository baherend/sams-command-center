-- Identity hardening, final step: browser clients no longer read plaintext identity values
-- and no longer write to crdc.researchers directly. Registration goes through the
-- register-researcher edge function (service_role); profile edits keep their column-level UPDATE.
-- Known leftover: 8 internal test rows whose national IDs fail validation still hold plaintext
-- (they cannot be encrypted); clients cannot read it after this migration.

revoke select (national_id, passport_no) on table crdc.researchers from anon, authenticated;
revoke insert on table crdc.researchers from anon, authenticated;