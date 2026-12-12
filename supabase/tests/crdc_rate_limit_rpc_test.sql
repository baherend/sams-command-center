BEGIN;
SELECT plan(6);

SELECT ok(has_function_privilege('service_role', 'crdc.check_rate_limit(text,integer,integer)', 'execute'),
  'the Edge Functions (service_role) can call the crdc entry point');
SELECT ok(NOT has_function_privilege('anon', 'crdc.check_rate_limit(text,integer,integer)', 'execute'), 'visitors cannot call it');
SELECT ok(NOT has_function_privilege('authenticated', 'crdc.check_rate_limit(text,integer,integer)', 'execute'), 'signed-in users cannot call it');

SET LOCAL ROLE service_role;
SELECT is(crdc.check_rate_limit('test:rl', 2, 600), true, 'first hit is allowed');
SELECT is(crdc.check_rate_limit('test:rl', 2, 600), true, 'second hit is allowed');
SELECT is(crdc.check_rate_limit('test:rl', 2, 600), false, 'third hit within the window is refused');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
