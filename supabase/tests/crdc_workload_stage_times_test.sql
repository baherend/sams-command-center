BEGIN;
SELECT plan(20);

-- Synthetic staff and one researcher with a request whose single item has a known history.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('d8000000-0000-0000-0000-000000000001','authenticated','authenticated','w8-admin@example.test','',now(),'{}','{}',now(),now()),
  ('d8000000-0000-0000-0000-000000000002','authenticated','authenticated','w8-viewer@example.test','',now(),'{}','{}',now(),now()),
  ('d8000000-0000-0000-0000-000000000003','authenticated','authenticated','w8-reviewer@example.test','',now(),'{}','{}',now(),now()),
  ('d8000000-0000-0000-0000-000000000004','authenticated','authenticated','w8-idle@example.test','',now(),'{}','{}',now(),now()),
  ('d8000000-0000-0000-0000-000000000005','authenticated','authenticated','w8-cashier@example.test','',now(),'{}','{}',now(),now()),
  ('d8000000-0000-0000-0000-000000000006','authenticated','authenticated','w8-inactive@example.test','',now(),'{}','{}',now(),now()),
  ('d8000000-0000-0000-0000-000000000010','authenticated','authenticated','w8-researcher@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active) VALUES
  ('d8200000-0000-0000-0000-000000000001','d8000000-0000-0000-0000-000000000001','W8 Admin','admin',true),
  ('d8200000-0000-0000-0000-000000000002','d8000000-0000-0000-0000-000000000002','W8 Viewer','viewer',true),
  ('d8200000-0000-0000-0000-000000000003','d8000000-0000-0000-0000-000000000003','W8 Reviewer','reviewer',true),
  ('d8200000-0000-0000-0000-000000000004','d8000000-0000-0000-0000-000000000004','W8 Idle','statistician',true),
  ('d8200000-0000-0000-0000-000000000005','d8000000-0000-0000-0000-000000000005','W8 Cashier','cashier',true),
  ('d8200000-0000-0000-0000-000000000006','d8000000-0000-0000-0000-000000000006','W8 Inactive','reviewer',false);
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email) VALUES
  ('d8100000-0000-0000-0000-000000000010','d8000000-0000-0000-0000-000000000010','W8 Researcher','egyptian','29001010108001',1,'w8-researcher@example.test');
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count) VALUES
  ('d8100000-0000-0000-0000-000000000010','paper','W8 REQUEST',20);

-- Four items for the reviewer: in revisions, in progress, delivered, and one still waiting for payment.
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due,assigned_staff_id)
SELECT sr.request_id, f.fee_id, st.status_id, crdc.calc_fee(f.fee_id, sr.page_count), 'd8200000-0000-0000-0000-000000000003'
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id = (SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian')
JOIN crdc.request_statuses st ON st.code IN ('REVISIONS','IN_PROGRESS','DELIVERED','PAYMENT_ORDER')
WHERE sr.work_title = 'W8 REQUEST';
SELECT set_config('test.w8.item', (SELECT i.item_id::text FROM crdc.request_items i JOIN crdc.request_statuses s ON s.status_id=i.status_id
  JOIN crdc.service_requests sr ON sr.request_id=i.request_id WHERE sr.work_title='W8 REQUEST' AND s.code='REVISIONS'), true);

-- Known history for the revisions item: 2 days submitted, 4 days payment order, 1 day paid,
-- 3 days in progress, then in revisions for the last 5 days (still waiting).
DELETE FROM crdc.request_status_history WHERE item_id = current_setting('test.w8.item')::bigint;
INSERT INTO crdc.request_status_history(item_id,status_id,changed_at)
SELECT current_setting('test.w8.item')::bigint, st.status_id, now() - make_interval(days => d)
FROM (VALUES ('SUBMITTED',15),('PAYMENT_ORDER',13),('PAID',9),('IN_PROGRESS',8),('REVISIONS',5)) v(code,d)
JOIN crdc.request_statuses st ON st.code = v.code;
-- Its payment: the researcher submitted the receipt 10 days ago, 3 days into the payment-order stint
-- (which ran from 13 to 9 days ago), so the treasury took the remaining day.
INSERT INTO crdc.payments(request_id,payment_order_no,amount,currency,channel)
SELECT sr.request_id, 'W8-PO-1', i.amount_due, i.currency, 'treasury'
FROM crdc.service_requests sr JOIN crdc.request_items i ON i.request_id = sr.request_id
WHERE i.item_id = current_setting('test.w8.item')::bigint;
UPDATE crdc.request_items SET payment_id = (SELECT payment_id FROM crdc.payments WHERE payment_order_no='W8-PO-1')
WHERE item_id = current_setting('test.w8.item')::bigint;
-- Back-dating the submission bypasses the receipt-workflow guard trigger for this fixture only.
SET LOCAL session_replication_role = replica;
UPDATE crdc.payments SET submitted_by_researcher_at = now() - interval '10 days' WHERE payment_order_no='W8-PO-1';
SET LOCAL session_replication_role = origin;

-- Workload
SELECT set_config('request.jwt.claims','{"sub":"d8000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT open_items FROM crdc.get_staff_workload() WHERE staff_id='d8200000-0000-0000-0000-000000000003'), 2,
  'open items count only workable items: not delivered, not still waiting for payment');
SELECT is((SELECT revisions_items FROM crdc.get_staff_workload() WHERE staff_id='d8200000-0000-0000-0000-000000000003'), 1,
  'items in revisions are counted separately');
SELECT is((SELECT open_items FROM crdc.get_staff_workload() WHERE staff_id='d8200000-0000-0000-0000-000000000004'), 0,
  'an active statistician with no items is listed with zero');
SELECT ok(NOT EXISTS (SELECT 1 FROM crdc.get_staff_workload() WHERE staff_id IN
  ('d8200000-0000-0000-0000-000000000005','d8200000-0000-0000-0000-000000000006','d8200000-0000-0000-0000-000000000001')),
  'cashiers, admins and inactive staff are not listed');

-- Stage durations, as admin
SELECT set_config('test.w8.stages', crdc.get_stage_durations()::text, true);
RESET ROLE;
SELECT ok(NOT (current_setting('test.w8.stages')::jsonb @? '$[*] ? (@.status_code == "DELIVERED")'),
  'the terminal DELIVERED status is not reported');
SELECT is((SELECT count(*)::int FROM jsonb_array_elements(current_setting('test.w8.stages')::jsonb)), 6,
  'every non-terminal status is reported, including empty ones');
-- The seed may hold other history, so check this item's stints are reflected rather than exact medians.
SELECT ok((SELECT (e->>'finished_count')::int >= 1 FROM jsonb_array_elements(current_setting('test.w8.stages')::jsonb) e WHERE e->>'status_code'='PAYMENT_ORDER'),
  'a finished stint is counted for the stage it left');
SELECT ok((SELECT (e->>'waiting_count')::int >= 1 FROM jsonb_array_elements(current_setting('test.w8.stages')::jsonb) e WHERE e->>'status_code'='REVISIONS'),
  'an item still in a stage is counted as waiting there');
SELECT ok(NOT (current_setting('test.w8.stages') ~* '(researcher_id|auth_user|email|national|passport|full_name|item_id|request_id|payment_id|receipt_no|payment_order_no)'),
  'the payload carries no identities or case identifiers');

-- Exact numbers on this item alone: a one-day window cannot hold seed requests created earlier.
UPDATE crdc.service_requests SET created_at = now() WHERE work_title = 'W8 REQUEST';
UPDATE crdc.service_requests SET created_at = now() - interval '30 days' WHERE work_title <> 'W8 REQUEST' AND created_at > now() - interval '2 days';
-- Seed items now waiting in revisions are counted whatever the window and would shift the
-- waiting median; move them on for this check only (rolled back with the test).
SET LOCAL session_replication_role = replica;
UPDATE crdc.request_items i SET status_id = (SELECT status_id FROM crdc.request_statuses WHERE code = 'IN_PROGRESS')
FROM crdc.service_requests sr
WHERE sr.request_id = i.request_id AND sr.work_title <> 'W8 REQUEST'
  AND i.status_id = (SELECT status_id FROM crdc.request_statuses WHERE code = 'REVISIONS');
SET LOCAL session_replication_role = origin;
SELECT set_config('request.jwt.claims','{"sub":"d8000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT set_config('test.w8.day', crdc.get_stage_durations(1)::text, true);
RESET ROLE;
SELECT is((SELECT (e->>'median_days')::numeric FROM jsonb_array_elements(current_setting('test.w8.day')::jsonb) e WHERE e->>'status_code'='PAYMENT_ORDER'),
  4.0, 'viewer: payment order took 4 days');
SELECT is((SELECT (e->>'median_days')::numeric FROM jsonb_array_elements(current_setting('test.w8.day')::jsonb) e WHERE e->>'status_code'='IN_PROGRESS'),
  3.0, 'in progress took 3 days before revisions');
SELECT is((SELECT (e->>'waiting_median_days')::numeric FROM jsonb_array_elements(current_setting('test.w8.day')::jsonb) e WHERE e->>'status_code'='REVISIONS'),
  5.0, 'the item has waited 5 days in revisions so far');
SELECT is((SELECT (e->>'researcher_median_days')::numeric FROM jsonb_array_elements(current_setting('test.w8.day')::jsonb) e WHERE e->>'status_code'='PAYMENT_ORDER'),
  3.0, 'payment order: the researcher took 3 days to submit the receipt');
SELECT is((SELECT (e->>'treasury_median_days')::numeric FROM jsonb_array_elements(current_setting('test.w8.day')::jsonb) e WHERE e->>'status_code'='PAYMENT_ORDER'),
  1.0, 'payment order: the treasury took 1 day to verify it');

-- An old request still stuck stays visible in a short window; its finished stints do not.
UPDATE crdc.service_requests SET created_at = now() - interval '100 days' WHERE work_title = 'W8 REQUEST';
SET LOCAL ROLE authenticated;
SELECT set_config('test.w8.old', crdc.get_stage_durations(1)::text, true);
RESET ROLE;
SELECT ok((SELECT (e->>'waiting_count')::int >= 1 FROM jsonb_array_elements(current_setting('test.w8.old')::jsonb) e WHERE e->>'status_code'='REVISIONS'),
  'items waiting now are counted whatever the period filter');
SELECT is((SELECT (e->>'finished_count')::int FROM jsonb_array_elements(current_setting('test.w8.old')::jsonb) e WHERE e->>'status_code'='PAYMENT_ORDER'),
  0, 'finished stints of requests outside the period are left out');

-- Who may call
SELECT set_config('request.jwt.claims','{"sub":"d8000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT * FROM crdc.get_staff_workload()$$, '42501', NULL, 'a viewer cannot see staff workload');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d8000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT crdc.get_stage_durations()$$, '42501', NULL, 'a reviewer cannot see stage durations');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d8000000-0000-0000-0000-000000000010","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT * FROM crdc.get_staff_workload()$$, '42501', NULL, 'a researcher cannot see staff workload');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d8000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT crdc.get_stage_durations(0)$$, '22023', NULL, 'p_days below 1 is rejected');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
