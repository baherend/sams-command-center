-- Make the Edge Functions' rate limits actually run.
--
-- register-researcher, reveal-researcher-identity and review-identity-document call
-- `rpc('check_rate_limit')` on a client whose schema is `crdc`. The function lived only in
-- `private`, which the API does not expose, so every call failed, the functions ignored the error,
-- and no limit was ever applied. This adds the `crdc` entry point they call, for service_role only.
-- The functions now also refuse the request when the check fails (fail closed), in the same PR.

create or replace function crdc.check_rate_limit(
  p_bucket_key text,
  p_max_hits integer,
  p_window_seconds integer
) returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.check_rate_limit(p_bucket_key, p_max_hits, p_window_seconds);
$$;

revoke all on function crdc.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function crdc.check_rate_limit(text, integer, integer) to service_role;
