begin;
select plan(5);

select is(
  (select count(*) from pg_policies
    where schemaname = 'crdc' and tablename = 'service_requests'
      and policyname = 'Researchers can update own request file_url'),
  0::bigint,
  'legacy file_url update policy is gone'
);

select ok(
  not exists (
    select 1 from information_schema.column_privileges
    where table_schema = 'crdc' and table_name = 'service_requests'
      and column_name = 'file_url' and grantee = 'authenticated' and privilege_type = 'UPDATE'
  ),
  'authenticated has no UPDATE privilege on service_requests.file_url'
);

select has_function('crdc', 'prevent_duplicate_recent_request', 'duplicate-request guard function is tracked in migrations');
select has_trigger('crdc', 'service_requests', 'trg_prevent_duplicate_recent_request', 'duplicate-request guard trigger exists');
select trigger_is('crdc', 'service_requests', 'trg_prevent_duplicate_recent_request', 'crdc', 'prevent_duplicate_recent_request', 'trigger runs the guard function');

select * from finish();
rollback;