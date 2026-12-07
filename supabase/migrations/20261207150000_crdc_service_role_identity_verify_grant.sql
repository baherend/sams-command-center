-- The review-identity-document Edge Function runs as service_role and sets identity_verified_at on approval.
-- Grant only what it needs: read the key column (for the WHERE clause) and update that one column.

grant select (researcher_id), update (identity_verified_at) on table crdc.researchers to service_role;
