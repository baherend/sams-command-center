-- Remove an orphaned helper that existed only in the live database (found by comparing the live
-- database with the migrations on 2026-12-03). Nothing references it: no function, policy or trigger,
-- and the admin-assignment policy on crdc.request_items already performs the same check inline.
-- No CASCADE on purpose: if something unexpected depends on it, this migration fails instead of
-- silently dropping the dependency.
drop function if exists private.crdc_can_assign_staff_to_service(uuid, smallint);