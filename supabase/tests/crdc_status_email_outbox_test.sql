BEGIN;
select plan(28);

-- Synthetic researcher, request and item.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('d9000000-0000-0000-0000-000000000001','authenticated','authenticated','r9-researcher@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email)
VALUES ('d9100000-0000-0000-0000-000000000001','d9000000-0000-0000-0000-000000000001','R9 Synthetic Researcher','egyptian','29001010109001',1,'r9-researcher@example.test');
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count)
VALUES ('d9100000-0000-0000-0000-000000000001','paper','R9 OUTBOX TEST',20);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due)
SELECT sr.request_id,f.fee_id,st.status_id,crdc.calc_fee(f.fee_id,sr.page_count)
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id=(SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian')
JOIN crdc.request_statuses st ON st.code='SUBMITTED'
WHERE sr.work_title='R9 OUTBOX TEST';
SELECT set_config('test.r9.item',(SELECT i.item_id::text FROM crdc.request_items i JOIN crdc.service_requests sr USING(request_id) WHERE sr.work_title='R9 OUTBOX TEST'),true);
CREATE TEMP TABLE r9_ids(outbox_id bigint);
GRANT ALL ON r9_ids TO service_role;
DELETE FROM crdc.notification_outbox;

-- Queueing
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='crdc.notification_outbox'::regclass), 'outbox has RLS enabled');
INSERT INTO crdc.request_status_history(item_id,status_id,note)
SELECT current_setting('test.r9.item')::bigint, status_id, 'R9 in progress' FROM crdc.request_statuses WHERE code='IN_PROGRESS';
SELECT is((SELECT count(*) FROM crdc.notification_outbox)::int, 0, 'IN_PROGRESS does not queue an email');
INSERT INTO crdc.request_status_history(item_id,status_id,note)
SELECT current_setting('test.r9.item')::bigint, status_id, 'R9 private staff note' FROM crdc.request_statuses WHERE code='REVISIONS';
SELECT is((SELECT event FROM crdc.notification_outbox), 'REVISIONS', 'REVISIONS queues one email');
SELECT is((SELECT request_id FROM crdc.notification_outbox),
          (SELECT request_id FROM crdc.request_items WHERE item_id=current_setting('test.r9.item')::bigint), 'queued email points at the request');

-- No access for signed-in users or visitors
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"d9000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SELECT throws_ok($$SELECT count(*) FROM crdc.notification_outbox$$, '42501', NULL, 'a researcher cannot read the outbox');
SELECT throws_ok($$SELECT * FROM crdc.claim_status_emails(10)$$, '42501', NULL, 'a researcher cannot claim emails');
SELECT throws_ok($$SELECT crdc.finish_status_email(1)$$, '42501', NULL, 'a researcher cannot finish emails');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT * FROM crdc.claim_status_emails(10)$$, '42501', NULL, 'a visitor cannot claim emails');
RESET ROLE;

-- Claim and finish as service_role
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT * FROM crdc.claim_status_emails(0)$$, '22023', NULL, 'p_limit is bounded');
INSERT INTO r9_ids SELECT outbox_id FROM crdc.claim_status_emails(10);
SELECT is((SELECT count(*) FROM r9_ids)::int, 1, 'service_role claims the pending email');
RESET ROLE;
SELECT is((SELECT attempts FROM crdc.notification_outbox), 1::smallint, 'claiming counts an attempt');
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*) FROM crdc.claim_status_emails(10))::int, 0, 'a claimed email is not claimed twice');
SELECT lives_ok($$SELECT crdc.finish_status_email((SELECT outbox_id FROM r9_ids), 'provider timeout')$$, 'a failed send is recorded');
RESET ROLE;
SELECT is((SELECT last_error FROM crdc.notification_outbox), 'provider timeout', 'the error is kept for the admin');
SET LOCAL ROLE service_role;
SELECT is((SELECT recipient FROM crdc.claim_status_emails(10)), 'r9-researcher@example.test', 'a failed email is claimable again, with the researcher address');
SELECT lives_ok($$SELECT crdc.finish_status_email((SELECT outbox_id FROM r9_ids))$$, 'a successful send is recorded');
SELECT throws_ok($$SELECT crdc.finish_status_email((SELECT outbox_id FROM r9_ids))$$, 'P0002', NULL, 'a sent email cannot be finished again');
RESET ROLE;
SELECT ok((SELECT sent_at IS NOT NULL AND last_error IS NULL FROM crdc.notification_outbox), 'the email is marked sent');

-- Retry limit
UPDATE crdc.notification_outbox SET sent_at=NULL, claimed_at=NULL, attempts=5;
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*) FROM crdc.claim_status_emails(10))::int, 0, 'an email that failed 5 times is not retried');
RESET ROLE;

-- 48-hour boundary (now() is fixed for the whole test transaction)
DELETE FROM crdc.notification_outbox;
INSERT INTO crdc.request_status_history(item_id,status_id,note)
SELECT current_setting('test.r9.item')::bigint, status_id, 'R9 completed' FROM crdc.request_statuses WHERE code='COMPLETED';
UPDATE crdc.notification_outbox SET created_at = now() - interval '48 hours';
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*) FROM crdc.claim_status_emails(10))::int, 1, 'an email exactly 48 hours old is still sent');
RESET ROLE;
UPDATE crdc.notification_outbox SET claimed_at = NULL, attempts = 0, created_at = now() - interval '48 hours 1 second';
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*) FROM crdc.claim_status_emails(10))::int, 0, 'an email 48 hours and 1 second old is not claimed');
RESET ROLE;
SELECT ok((SELECT skipped_at IS NOT NULL AND sent_at IS NULL FROM crdc.notification_outbox), 'it is marked skipped, not sent');

-- Skipped while being sent (the send ran past the 10-minute claim window)
DELETE FROM crdc.notification_outbox;
INSERT INTO crdc.request_status_history(item_id,status_id,note)
SELECT current_setting('test.r9.item')::bigint, status_id, 'R9 delivered' FROM crdc.request_statuses WHERE code='DELIVERED';
DELETE FROM r9_ids;
SET LOCAL ROLE service_role;
INSERT INTO r9_ids SELECT outbox_id FROM crdc.claim_status_emails(10);
RESET ROLE;
UPDATE crdc.notification_outbox SET created_at = now() - interval '49 hours', claimed_at = now() - interval '11 minutes';
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*) FROM crdc.claim_status_emails(10))::int, 0, 'another run skips the stale row instead of claiming it');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT crdc.finish_status_email((SELECT outbox_id FROM r9_ids))$$, 'finishing a row skipped mid-send does not fail');
RESET ROLE;
SELECT ok((SELECT sent_at IS NOT NULL AND skipped_at IS NOT NULL FROM crdc.notification_outbox), 'a send that did succeed is still recorded as sent');
UPDATE crdc.notification_outbox SET sent_at = NULL;
SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT crdc.finish_status_email((SELECT outbox_id FROM r9_ids), 'provider timeout')$$, 'a failure on a skipped row does not fail either');
RESET ROLE;
SELECT ok((SELECT sent_at IS NULL AND skipped_at IS NOT NULL FROM crdc.notification_outbox), 'and the row stays skipped');
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT crdc.finish_status_email(-1)$$, 'P0002', NULL, 'an unknown row still raises');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
