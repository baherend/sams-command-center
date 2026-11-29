BEGIN;
select plan(24);

-- Synthetic identities: two researchers, an assigned reviewer, an unassigned reviewer, an admin.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('d7000000-0000-0000-0000-000000000001','authenticated','authenticated','r7-owner@example.test','',now(),'{}','{}',now(),now()),
  ('d7000000-0000-0000-0000-000000000002','authenticated','authenticated','r7-other@example.test','',now(),'{}','{}',now(),now()),
  ('d7000000-0000-0000-0000-000000000101','authenticated','authenticated','r7-reviewer@example.test','',now(),'{}','{}',now(),now()),
  ('d7000000-0000-0000-0000-000000000102','authenticated','authenticated','r7-unassigned@example.test','',now(),'{}','{}',now(),now()),
  ('d7000000-0000-0000-0000-000000000103','authenticated','authenticated','r7-admin@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email) VALUES
  ('d7100000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','R7 Owner','egyptian','29001010107001',1,'r7-owner@example.test'),
  ('d7100000-0000-0000-0000-000000000002','d7000000-0000-0000-0000-000000000002','R7 Other','egyptian','29001010107002',1,'r7-other@example.test');
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active) VALUES
  ('d7200000-0000-0000-0000-000000000101','d7000000-0000-0000-0000-000000000101','R7 Reviewer','reviewer',true),
  ('d7200000-0000-0000-0000-000000000102','d7000000-0000-0000-0000-000000000102','R7 Unassigned','reviewer',true),
  ('d7200000-0000-0000-0000-000000000103','d7000000-0000-0000-0000-000000000103','R7 Admin','admin',true);
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count) VALUES
  ('d7100000-0000-0000-0000-000000000001','paper','R7 OWNER REQUEST',20),
  ('d7100000-0000-0000-0000-000000000002','paper','R7 OTHER REQUEST',20);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due,assigned_staff_id)
SELECT sr.request_id,f.fee_id,st.status_id,crdc.calc_fee(f.fee_id,sr.page_count),'d7200000-0000-0000-0000-000000000101'
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id=(SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian')
JOIN crdc.request_statuses st ON st.code='IN_PROGRESS'
WHERE sr.work_title='R7 OWNER REQUEST';
SELECT set_config('test.r7.req',(SELECT request_id::text FROM crdc.service_requests WHERE work_title='R7 OWNER REQUEST'),true);
SELECT set_config('test.r7.dir','d7000000-0000-0000-0000-000000000001/'||current_setting('test.r7.req')||'/',true);
-- The original file, attached at creation (set directly here; its own flow is tested in crdc_research_files_test.sql).
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
  ('research-files',current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000001.pdf','{"mimetype":"application/pdf","size":2048}');
UPDATE crdc.service_requests SET research_file_path = current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000001.pdf'
WHERE request_id = current_setting('test.r7.req')::bigint;

SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'crdc.research_file_versions'::regclass)
  AND NOT has_table_privilege('authenticated','crdc.research_file_versions','INSERT')
  AND NOT has_table_privilege('authenticated','crdc.research_file_versions','UPDATE')
  AND NOT has_table_privilege('authenticated','crdc.research_file_versions','DELETE')
  AND NOT has_table_privilege('anon','crdc.research_file_versions','SELECT'),
  'versions table has RLS, read-only for signed-in users, closed to visitors');

-- Not in revisions: no new upload, no submission.
SELECT set_config('request.jwt.claims','{"sub":"d7000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000002.pdf','{"mimetype":"application/pdf","size":2048}'::jsonb)$$,
  '42501', NULL, 'no upload while the request is not in revisions');
RESET ROLE;
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
  ('research-files',current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000002.pdf','{"mimetype":"application/pdf","size":2048}');
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000002.pdf')$$,
  '55000', NULL, 'no submission while the request is not in revisions');
RESET ROLE;

-- Revisions requested.
UPDATE crdc.request_items SET status_id = (SELECT status_id FROM crdc.request_statuses WHERE code='REVISIONS')
WHERE request_id = current_setting('test.r7.req')::bigint;
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000003.docx','{"mimetype":"application/vnd.openxmlformats-officedocument.wordprocessingml.document","size":4096}'::jsonb)$$,
  'the owner uploads a revised file while revisions are requested');
SELECT is(
  crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000003.docx'),
  2, 'the first revision is version 2');
SELECT is(
  crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000002.pdf'),
  3, 'the next revision is version 3');
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000003.docx')$$,
  '23505', NULL, 'the same file cannot be recorded twice');
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000001.pdf')$$,
  '23505', NULL, 'the original file cannot be re-sent as a revision');
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000009.pdf')$$,
  '23514', NULL, 'a file that was never uploaded is rejected');
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, 'requests/1/x.pdf')$$,
  '22023', NULL, 'a path outside the caller''s folder is rejected');
SELECT throws_ok(
  $$INSERT INTO crdc.research_file_versions(request_id,version_no,storage_path) VALUES (current_setting('test.r7.req')::bigint, 9, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000004.pdf')$$,
  '42501', NULL, 'the versions table cannot be written directly');
SELECT is((SELECT array_agg(version_no ORDER BY version_no) FROM crdc.research_file_versions WHERE request_id = current_setting('test.r7.req')::bigint),
  ARRAY[2,3], 'the owner sees both revised versions');
RESET ROLE;

-- Another researcher.
SELECT set_config('request.jwt.claims','{"sub":"d7000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, 'd7000000-0000-0000-0000-000000000002/'||current_setting('test.r7.req')||'/d7300000-0000-0000-0000-000000000005.pdf')$$,
  'P0002', NULL, 'another researcher cannot submit to this request');
SELECT is((SELECT count(*)::int FROM crdc.research_file_versions WHERE request_id = current_setting('test.r7.req')::bigint), 0,
  'another researcher sees no versions');
SELECT is((SELECT count(*)::int FROM storage.objects WHERE name = current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000003.docx'), 0,
  'another researcher cannot read a revised file');
RESET ROLE;

-- Assigned reviewer, unassigned reviewer, admin.
SELECT set_config('request.jwt.claims','{"sub":"d7000000-0000-0000-0000-000000000101","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.research_file_versions WHERE request_id = current_setting('test.r7.req')::bigint), 2,
  'the assigned reviewer sees the versions');
SELECT is((SELECT count(*)::int FROM storage.objects WHERE name = current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000003.docx'), 1,
  'the assigned reviewer can read a revised file');
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000002.pdf')$$,
  '42501', NULL, 'staff cannot submit revised files');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d7000000-0000-0000-0000-000000000102","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.research_file_versions WHERE request_id = current_setting('test.r7.req')::bigint)
  + (SELECT count(*)::int FROM storage.objects WHERE name = current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000003.docx'), 0,
  'an unassigned reviewer sees no versions and cannot read the file');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d7000000-0000-0000-0000-000000000103","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.research_file_versions WHERE request_id = current_setting('test.r7.req')::bigint), 2,
  'an admin sees the versions');
RESET ROLE;

-- Upload cap per request folder: 25 objects.
INSERT INTO storage.objects(bucket_id,name,metadata)
SELECT 'research-files', current_setting('test.r7.dir')||'d7400000-0000-0000-0000-'||lpad(g::text,12,'0')||'.pdf', '{"mimetype":"application/pdf","size":1}'
FROM generate_series(1, 22) g;
SELECT set_config('request.jwt.claims','{"sub":"d7000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',current_setting('test.r7.dir')||'d7300000-0000-0000-0000-000000000006.pdf','{"mimetype":"application/pdf","size":2048}'::jsonb)$$,
  '42501', NULL, 'no upload once the request folder holds 25 files');
RESET ROLE;

-- Back to in progress: revisions closed again.
UPDATE crdc.request_items SET status_id = (SELECT status_id FROM crdc.request_statuses WHERE code='IN_PROGRESS')
WHERE request_id = current_setting('test.r7.req')::bigint;
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT crdc.submit_revised_research_file(current_setting('test.r7.req')::bigint, current_setting('test.r7.dir')||'d7400000-0000-0000-0000-000000000001.pdf')$$,
  '55000', NULL, 'no submission after work resumes');
SELECT is((SELECT count(*)::int FROM crdc.research_file_versions WHERE request_id = current_setting('test.r7.req')::bigint), 2,
  'versions stay visible after work resumes');
RESET ROLE;

SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT crdc.submit_revised_research_file(1, 'x')$$, '42501', NULL, 'visitors cannot call submit');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
