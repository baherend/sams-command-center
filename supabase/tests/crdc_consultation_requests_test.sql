BEGIN;
SELECT plan(27);

INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('d9000000-0000-0000-0000-000000000001','authenticated','authenticated','c9-admin@example.test','',now(),'{}','{}',now(),now()),
  ('d9000000-0000-0000-0000-000000000002','authenticated','authenticated','c9-viewer@example.test','',now(),'{}','{}',now(),now()),
  ('d9000000-0000-0000-0000-000000000003','authenticated','authenticated','c9-researcher@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active) VALUES
  ('d9200000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000001','C9 Admin','admin',true),
  ('d9200000-0000-0000-0000-000000000002','d9000000-0000-0000-0000-000000000002','C9 Viewer','viewer',true);
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email) VALUES
  ('d9100000-0000-0000-0000-000000000003','d9000000-0000-0000-0000-000000000003','C9 Researcher','egyptian','29001010109001',1,'c9-researcher@example.test');

SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'crdc.consultation_requests'::regclass)
  AND NOT has_table_privilege('anon','crdc.consultation_requests','SELECT')
  AND NOT has_table_privilege('authenticated','crdc.consultation_requests','INSERT')
  AND NOT has_table_privilege('authenticated','crdc.consultation_requests','UPDATE'),
  'requests table has RLS and no direct writes');
SELECT is((SELECT prosecdef FROM pg_proc WHERE proname='submit_consultation_request'), true, 'public submit is SECURITY DEFINER');
SELECT ok((SELECT proconfig FROM pg_proc WHERE proname='submit_consultation_request') @> ARRAY['search_path=""'], 'public submit pins an empty search_path');

-- Visitor
SET LOCAL ROLE anon;
SELECT is(crdc_public.submit_consultation_request('  C9 Ministry  ','government','250_999',ARRAY['digital','hr','digital'],
  'We need a digital transformation plan for our services.','Mona Test','HR manager','  C9-Client@Example.TEST ','+20 100-000-0000',true),
  '{"ok": true}'::jsonb, 'a visitor submits a request');
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Org','private','lt50',ARRAY['finance'],'A need of at least twenty characters.','Name',NULL,'c9-x@example.test',NULL,false)$$,
  '22023', 'Consent is required to contact you', 'consent is required');
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Org','private','lt50',ARRAY['marketing'],'A need of at least twenty characters.','Name',NULL,'c9-x@example.test',NULL,true)$$,
  '22023', NULL, 'unknown areas are rejected');
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Org','private','lt50',ARRAY['finance'],'too short','Name',NULL,'c9-x@example.test',NULL,true)$$,
  '22023', NULL, 'a too-short description is rejected');
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Org','private','lt50',ARRAY['finance'],'A need of at least twenty characters.','Name',NULL,'not-an-email',NULL,true)$$,
  '22023', 'Invalid contact email', 'an invalid email is rejected');
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Org','private','lt50',ARRAY['finance'],'A need of at least twenty characters.','Name',NULL,'c9-x@example.test','12ab',true)$$,
  '22023', 'Invalid contact phone', 'an invalid phone is rejected');
SELECT is(crdc_public.submit_consultation_request('Bot Org','private','lt50',ARRAY['finance'],'A need of at least twenty characters.','Bot',NULL,'c9-bot@example.test',NULL,true,'http://spam.example'),
  '{"ok": true}'::jsonb, 'a filled honeypot answers ok');
-- Form v2: phone required; sector and size optional; the job title is ignored.
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Org','private','lt50',ARRAY['finance'],'A need of at least twenty characters.','Name',NULL,'c9-nophone@example.test',NULL,true)$$,
  '22023', 'Invalid contact phone', 'a phone number is required');
SELECT is(crdc_public.submit_consultation_request('C9 Small Org',NULL,'',ARRAY['quality'],'A need of at least twenty characters.','Sara Test','Director','c9-optional@example.test','0123 456 7890',true),
  '{"ok": true}'::jsonb, 'type and size may be left empty');
SELECT is(crdc_public.submit_consultation_request('C9 Unsure Org',NULL,NULL,ARRAY['unsure'],'We are not sure which area fits our problem.','Ali Test',NULL,'c9-unsure@example.test','01000000001',true),
  '{"ok": true}'::jsonb, 'an organization may answer "not sure yet"');
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Org',NULL,NULL,ARRAY['unsure','hr'],'A need of at least twenty characters.','Name',NULL,'c9-mixed@example.test','01000000002',true)$$,
  '22023', NULL, '"not sure yet" cannot be combined with an area');
SELECT throws_ok($$SELECT count(*) FROM crdc.consultation_requests$$, '42501', NULL, 'visitors cannot read requests');
SELECT throws_ok($$SELECT crdc.update_consultation_request(1,'won',NULL)$$, '42501', NULL, 'visitors cannot call the admin function');
RESET ROLE;

SELECT is((SELECT count(*)::int FROM crdc.consultation_requests WHERE contact_email = 'c9-bot@example.test'), 0, 'the honeypot submission was not stored');
SELECT is((SELECT row(sector, employee_band, contact_role, contact_phone)::text FROM crdc.consultation_requests WHERE contact_email = 'c9-optional@example.test'),
  row(NULL::text, NULL::text, NULL::text, '01234567890')::text, 'optional fields are stored as empty and the job title is not kept');
SELECT is((SELECT row(contact_email, contact_phone, org_name, areas, status)::text FROM crdc.consultation_requests WHERE contact_email='c9-client@example.test'),
  row('c9-client@example.test','+201000000000','C9 Ministry',ARRAY['digital','hr'],'new')::text,
  'stored values are normalised: email lower-cased, phone compacted, areas de-duplicated, status new');

-- Per-email limit: 3 per 24 hours.
SET LOCAL ROLE anon;
SELECT crdc_public.submit_consultation_request('C9 Ministry','government','250_999',ARRAY['quality'],'Second request with enough characters.','Mona Test',NULL,'c9-client@example.test','01000000000',true);
SELECT crdc_public.submit_consultation_request('C9 Ministry','government','250_999',ARRAY['quality'],'Third request with enough characters.','Mona Test',NULL,'c9-client@example.test','01000000000',true);
SELECT throws_ok($$SELECT crdc_public.submit_consultation_request('C9 Ministry','government','250_999',ARRAY['quality'],'Fourth request with enough characters.','Mona Test',NULL,'C9-CLIENT@example.test','01000000000',true)$$,
  '54000', NULL, 'a fourth request from the same email within a day is refused');
RESET ROLE;

-- Who reads and updates
SELECT set_config('test.c9.id', (SELECT min(consultation_id)::text FROM crdc.consultation_requests WHERE contact_email='c9-client@example.test'), true);
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.consultation_requests), 0, 'a viewer sees no requests');
SELECT throws_ok($$SELECT crdc.update_consultation_request(current_setting('test.c9.id')::bigint,'contacted',NULL)$$, '42501', NULL, 'a viewer cannot update');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.consultation_requests), 0, 'a researcher sees no requests');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.consultation_requests WHERE contact_email='c9-client@example.test'), 3, 'an admin sees the requests');
SELECT lives_ok($$SELECT crdc.update_consultation_request(current_setting('test.c9.id')::bigint,'contacted','  Called on Sunday  ')$$, 'an admin updates status and notes');
SELECT throws_ok($$SELECT crdc.update_consultation_request(current_setting('test.c9.id')::bigint,'paid',NULL)$$, '22023', NULL, 'unknown statuses are rejected');
RESET ROLE;
SELECT is((SELECT row(status, staff_notes, updated_by)::text FROM crdc.consultation_requests WHERE consultation_id = current_setting('test.c9.id')::bigint),
  row('contacted','Called on Sunday','d9200000-0000-0000-0000-000000000001'::uuid)::text, 'the update is recorded with the admin who made it');

SELECT * FROM finish();
ROLLBACK;
