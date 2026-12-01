BEGIN;
SELECT plan(23);

-- Synthetic staff and one researcher with three items whose histories are known.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('d9000000-0000-0000-0000-000000000001','authenticated','authenticated','t9-admin@example.test','',now(),'{}','{}',now(),now()),
  ('d9000000-0000-0000-0000-000000000002','authenticated','authenticated','t9-viewer@example.test','',now(),'{}','{}',now(),now()),
  ('d9000000-0000-0000-0000-000000000003','authenticated','authenticated','t9-reviewer@example.test','',now(),'{}','{}',now(),now()),
  ('d9000000-0000-0000-0000-000000000004','authenticated','authenticated','t9-other@example.test','',now(),'{}','{}',now(),now()),
  ('d9000000-0000-0000-0000-000000000010','authenticated','authenticated','t9-researcher@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active) VALUES
  ('d9200000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000001','T9 Admin','admin',true),
  ('d9200000-0000-0000-0000-000000000002','d9000000-0000-0000-0000-000000000002','T9 Viewer','viewer',true),
  ('d9200000-0000-0000-0000-000000000003','d9000000-0000-0000-0000-000000000003','T9 Reviewer','reviewer',true),
  ('d9200000-0000-0000-0000-000000000004','d9000000-0000-0000-0000-000000000004','T9 Other','reviewer',true);
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email) VALUES
  ('d9100000-0000-0000-0000-000000000010','d9000000-0000-0000-0000-000000000010','T9 Researcher','egyptian','29001010109001',1,'t9-researcher@example.test');
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count) VALUES
  ('d9100000-0000-0000-0000-000000000010','paper','T9 REQUEST',20);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due,assigned_staff_id)
SELECT sr.request_id, f.fee_id, st.status_id, crdc.calc_fee(f.fee_id, sr.page_count), 'd9200000-0000-0000-0000-000000000003'
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id = (SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian')
JOIN crdc.request_statuses st ON st.code IN ('REVISIONS','IN_PROGRESS','DELIVERED')
WHERE sr.work_title = 'T9 REQUEST';
SELECT set_config('test.t9.' || lower(s.code), i.item_id::text, true)
FROM crdc.request_items i JOIN crdc.request_statuses s ON s.status_id = i.status_id
JOIN crdc.service_requests sr ON sr.request_id = i.request_id WHERE sr.work_title = 'T9 REQUEST';

DELETE FROM crdc.request_status_history WHERE item_id IN (SELECT i.item_id FROM crdc.request_items i
  JOIN crdc.service_requests sr ON sr.request_id = i.request_id WHERE sr.work_title = 'T9 REQUEST');
INSERT INTO crdc.request_status_history(item_id,status_id,changed_at)
SELECT current_setting('test.t9.' || v.item)::bigint, st.status_id, now() - make_interval(days => v.d)
FROM (VALUES
  -- Open, now in revisions: 40 days elapsed, 3 days before the receipt was submitted, 5 in revisions.
  ('revisions','SUBMITTED',40),('revisions','PAYMENT_ORDER',38),('revisions','PAID',34),('revisions','IN_PROGRESS',33),('revisions','REVISIONS',5),
  -- Open, in progress: 25 days elapsed, 1 day of payment order with no submission time recorded.
  ('in_progress','SUBMITTED',25),('in_progress','PAYMENT_ORDER',24),('in_progress','PAID',23),('in_progress','IN_PROGRESS',22),
  -- Finished: completed after 38 days, 4 of them waiting on payment; delivery afterwards does not count.
  ('delivered','SUBMITTED',50),('delivered','PAYMENT_ORDER',49),('delivered','PAID',45),('delivered','IN_PROGRESS',44),('delivered','COMPLETED',12),('delivered','DELIVERED',10)
) v(item, code, d)
JOIN crdc.request_statuses st ON st.code = v.code;
INSERT INTO crdc.payments(request_id,payment_order_no,amount,currency,channel)
SELECT i.request_id, 'T9-PO-1', i.amount_due, i.currency, 'treasury'
FROM crdc.request_items i WHERE i.item_id = current_setting('test.t9.revisions')::bigint;
UPDATE crdc.request_items SET payment_id = (SELECT payment_id FROM crdc.payments WHERE payment_order_no='T9-PO-1')
WHERE item_id = current_setting('test.t9.revisions')::bigint;
-- Back-dating the submission bypasses the receipt-workflow guard trigger for this fixture only.
SET LOCAL session_replication_role = replica;
UPDATE crdc.payments SET submitted_by_researcher_at = now() - interval '35 days' WHERE payment_order_no='T9-PO-1';
SET LOCAL session_replication_role = origin;

-- Per item, as the assigned reviewer
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE t9_days ON COMMIT DROP AS
  SELECT * FROM crdc.get_item_center_days(ARRAY[current_setting('test.t9.revisions')::bigint,
    current_setting('test.t9.in_progress')::bigint, current_setting('test.t9.delivered')::bigint]);
RESET ROLE;
SELECT is((SELECT center_days FROM t9_days WHERE item_id = current_setting('test.t9.revisions')::bigint), 32.0,
  'researcher time is paused: payment order until the receipt was submitted, and revisions');
SELECT is((SELECT center_days FROM t9_days WHERE item_id = current_setting('test.t9.in_progress')::bigint), 24.0,
  'without a submission time the whole payment-order stint is researcher time');
SELECT is((SELECT center_days FROM t9_days WHERE item_id = current_setting('test.t9.delivered')::bigint), 34.0,
  'a finished item stops at its first completion, not at delivery');
SELECT is((SELECT count(*)::int FROM t9_days WHERE is_open), 2, 'items not yet completed are open');
SELECT is((SELECT target_level FROM t9_days WHERE item_id = current_setting('test.t9.revisions')::bigint), 'paused',
  'past the warning but waiting on the researcher: paused, not a warning the reviewer cannot act on');
SELECT is((SELECT target_level FROM t9_days WHERE item_id = current_setting('test.t9.in_progress')::bigint), 'warning',
  'open with the center for 24 days: warning');
SELECT is((SELECT target_level FROM t9_days WHERE item_id = current_setting('test.t9.delivered')::bigint), NULL,
  'finished items have no level');
SELECT is((SELECT DISTINCT target_days FROM t9_days), (SELECT target_days FROM private.service_target()),
  'the per-item result carries the single-source target');

-- RLS decides which items reach the calculation.
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000004","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.get_item_center_days(ARRAY[current_setting('test.t9.revisions')::bigint])), 0,
  'a reviewer gets nothing for items not assigned to them');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000010","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM crdc.get_item_center_days(ARRAY[current_setting('test.t9.revisions')::bigint,
  current_setting('test.t9.delivered')::bigint])), 2, 'a researcher gets their own items');
RESET ROLE;
SELECT ok(NOT has_function_privilege('anon', 'crdc.get_item_center_days(bigint[])', 'execute'), 'anon cannot call the per-item function');
SELECT ok(NOT has_function_privilege('anon', 'crdc.get_service_target_summary(integer)', 'execute'), 'anon cannot call the summary');

-- Summary, as viewer, on this request alone: a one-day window cannot hold seed requests created earlier.
UPDATE crdc.service_requests SET created_at = now() WHERE work_title = 'T9 REQUEST';
UPDATE crdc.service_requests SET created_at = now() - interval '30 days' WHERE work_title <> 'T9 REQUEST' AND created_at > now() - interval '2 days';
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT set_config('test.t9.sum', crdc.get_service_target_summary(1)::text, true);
RESET ROLE;
SELECT is((current_setting('test.t9.sum')::jsonb->>'target_days')::int, 30, 'target is 30 days, from the center guide');
SELECT is((current_setting('test.t9.sum')::jsonb->>'warning_days')::int, 20, 'warning starts after 20 days');
SELECT is((current_setting('test.t9.sum')::jsonb->>'completed_count')::int, 1, 'one completed item in the window');
SELECT is((current_setting('test.t9.sum')::jsonb->>'on_time_count')::int, 0, 'the 34-day item missed the target');
SELECT ok((current_setting('test.t9.sum')::jsonb->>'open_warning_count')::int >= 1,
  'open items past 20 days are counted whatever the window');
SELECT ok((current_setting('test.t9.sum')::jsonb->>'open_paused_count')::int >= 1,
  'paused items are counted apart from warnings');
SELECT ok(jsonb_array_length(current_setting('test.t9.sum')::jsonb->'workload_balance') >= 1,
  'workload balance is reported for roles with two or more active members');
SELECT ok(NOT (current_setting('test.t9.sum') ~* '(researcher_id|auth_user|email|national|passport|full_name|item_id|request_id|payment_id|work_title|staff_id)'),
  'the summary carries no identities or case identifiers');

-- Who may call the summary
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT crdc.get_service_target_summary()$$, '42501', NULL, 'a reviewer cannot see the summary');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000010","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT crdc.get_service_target_summary()$$, '42501', NULL, 'a researcher cannot see the summary');
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT crdc.get_service_target_summary(0)$$, '22023', NULL, 'p_days below 1 is rejected');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
