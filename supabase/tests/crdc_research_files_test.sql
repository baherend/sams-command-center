BEGIN;
select plan(18);

-- Synthetic identities: two researchers, an assigned reviewer, an unassigned reviewer, an admin.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('d6000000-0000-0000-0000-000000000001','authenticated','authenticated','r6-owner@example.test','',now(),'{}','{}',now(),now()),
  ('d6000000-0000-0000-0000-000000000002','authenticated','authenticated','r6-other@example.test','',now(),'{}','{}',now(),now()),
  ('d6000000-0000-0000-0000-000000000101','authenticated','authenticated','r6-reviewer@example.test','',now(),'{}','{}',now(),now()),
  ('d6000000-0000-0000-0000-000000000102','authenticated','authenticated','r6-unassigned@example.test','',now(),'{}','{}',now(),now()),
  ('d6000000-0000-0000-0000-000000000103','authenticated','authenticated','r6-admin@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email) VALUES
  ('d6100000-0000-0000-0000-000000000001','d6000000-0000-0000-0000-000000000001','R6 Owner','egyptian','29001010106001',1,'r6-owner@example.test'),
  ('d6100000-0000-0000-0000-000000000002','d6000000-0000-0000-0000-000000000002','R6 Other','egyptian','29001010106002',1,'r6-other@example.test');
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active) VALUES
  ('d6200000-0000-0000-0000-000000000101','d6000000-0000-0000-0000-000000000101','R6 Reviewer','reviewer',true),
  ('d6200000-0000-0000-0000-000000000102','d6000000-0000-0000-0000-000000000102','R6 Unassigned','reviewer',true),
  ('d6200000-0000-0000-0000-000000000103','d6000000-0000-0000-0000-000000000103','R6 Admin','admin',true);
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count) VALUES
  ('d6100000-0000-0000-0000-000000000001','paper','R6 OWNER REQUEST',20),
  ('d6100000-0000-0000-0000-000000000002','paper','R6 OTHER REQUEST',20);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due,assigned_staff_id)
SELECT sr.request_id,f.fee_id,st.status_id,crdc.calc_fee(f.fee_id,sr.page_count),'d6200000-0000-0000-0000-000000000101'
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id=(SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian')
JOIN crdc.request_statuses st ON st.code='SUBMITTED'
WHERE sr.work_title='R6 OWNER REQUEST';
SELECT set_config('test.r6.req',(SELECT request_id::text FROM crdc.service_requests WHERE work_title='R6 OWNER REQUEST'),true);
SELECT set_config('test.r6.other_req',(SELECT request_id::text FROM crdc.service_requests WHERE work_title='R6 OTHER REQUEST'),true);
SELECT set_config('test.r6.path','d6000000-0000-0000-0000-000000000001/'||current_setting('test.r6.req')||'/d6300000-0000-0000-0000-000000000001.pdf',true);

SELECT ok((SELECT NOT public AND file_size_limit = 20971520 FROM storage.buckets WHERE id='research-files'),
  'research-files bucket is private with a 20 MiB limit');

-- Upload rules (as the owner)
SELECT set_config('request.jwt.claims','{"sub":"d6000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',current_setting('test.r6.path'),'{"mimetype":"application/pdf","size":2048}'::jsonb)$$,
  'the owner uploads into their own folder for their own request');
SELECT throws_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',
    'd6000000-0000-0000-0000-000000000001/'||current_setting('test.r6.other_req')||'/d6300000-0000-0000-0000-000000000002.pdf','{"mimetype":"application/pdf","size":2048}'::jsonb)$$,
  '42501', NULL, 'cannot upload for a request owned by someone else');
SELECT throws_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',
    'd6000000-0000-0000-0000-000000000002/'||current_setting('test.r6.req')||'/d6300000-0000-0000-0000-000000000003.pdf','{"mimetype":"application/pdf","size":2048}'::jsonb)$$,
  '42501', NULL, 'cannot upload into another user''s folder');
SELECT throws_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',
    'requests/'||current_setting('test.r6.req')||'/1700000000000.pdf','{"mimetype":"application/pdf","size":2048}'::jsonb)$$,
  '42501', NULL, 'the old unscoped requests/... path is rejected');

-- Attach
SELECT throws_ok(
  $$SELECT crdc.attach_research_file(current_setting('test.r6.req')::bigint, 'requests/1/x.pdf')$$,
  '22023', NULL, 'a path outside the caller''s folder is rejected');
SELECT throws_ok(
  $$SELECT crdc.attach_research_file(current_setting('test.r6.other_req')::bigint,
    'd6000000-0000-0000-0000-000000000001/'||current_setting('test.r6.other_req')||'/d6300000-0000-0000-0000-000000000002.pdf')$$,
  'P0002', NULL, 'cannot attach to another researcher''s request');
SELECT throws_ok(
  $$SELECT crdc.attach_research_file(current_setting('test.r6.req')::bigint,
    'd6000000-0000-0000-0000-000000000001/'||current_setting('test.r6.req')||'/d6300000-0000-0000-0000-000000000009.pdf')$$,
  '23514', NULL, 'cannot attach a file that was never uploaded');
SELECT throws_ok(
  $$UPDATE crdc.service_requests SET research_file_path = current_setting('test.r6.path') WHERE request_id = current_setting('test.r6.req')::bigint$$,
  '42501', NULL, 'the column cannot be written directly');
SELECT lives_ok(
  $$SELECT crdc.attach_research_file(current_setting('test.r6.req')::bigint, current_setting('test.r6.path'))$$,
  'the owner attaches the uploaded file');
SELECT throws_ok(
  $$SELECT crdc.attach_research_file(current_setting('test.r6.req')::bigint, current_setting('test.r6.path'))$$,
  '23505', NULL, 'a second attach is rejected');
SELECT throws_ok(
  $$INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('research-files',
    'd6000000-0000-0000-0000-000000000001/'||current_setting('test.r6.req')||'/d6300000-0000-0000-0000-000000000004.pdf','{"mimetype":"application/pdf","size":2048}'::jsonb)$$,
  '42501', NULL, 'no new upload once a file is attached');
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id='research-files' AND name=current_setting('test.r6.path')), 1,
  'the owner can read their attached file');
RESET ROLE;

-- Who else can read it
SELECT set_config('request.jwt.claims','{"sub":"d6000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id='research-files' AND name=current_setting('test.r6.path')), 0,
  'another researcher cannot read it');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d6000000-0000-0000-0000-000000000101","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id='research-files' AND name=current_setting('test.r6.path')), 1,
  'the staff member assigned to the request can read it');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d6000000-0000-0000-0000-000000000102","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id='research-files' AND name=current_setting('test.r6.path')), 0,
  'an unassigned reviewer cannot read it');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d6000000-0000-0000-0000-000000000103","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id='research-files' AND name=current_setting('test.r6.path')), 1,
  'an admin can read it');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT crdc.attach_research_file(1, 'x')$$, '42501', NULL, 'visitors cannot call attach');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
