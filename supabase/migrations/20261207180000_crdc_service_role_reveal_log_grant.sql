-- reveal-researcher-identity runs as service_role and logs every reveal before decrypting.
-- Grant only what that insert needs: the seven columns it writes and usage of the id sequence.
-- No read, update or delete access, so the log stays append-only for service_role.

grant insert (researcher_id, revealed_by, staff_id, field_name, reason, ip_address, user_agent) on table crdc.identity_reveal_log to service_role;
grant usage on sequence crdc.identity_reveal_log_reveal_id_seq to service_role;
