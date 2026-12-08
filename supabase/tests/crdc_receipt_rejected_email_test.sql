BEGIN;
SELECT plan(10);

-- Synthetic researcher, cashier, one request with two services covered by one payment.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('da000000-0000-0000-0000-000000000001','authenticated','authenticated','rr-researcher@example.test','',now(),'{}','{}',now(),now()),
  ('da000000-0000-0000-0000-000000000002','authenticated','authenticated','rr-cashier@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active)
VALUES ('da200000-0000-0000-0000-000000000002','da000000-0000-0000-0000-000000000002','RR Cashier','cashier',true);
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email)
VALUES ('da100000-0000-0000-0000-000000000001','da000000-0000-0000-0000-000000000001','RR Synthetic Researcher','egyptian','29001010109011',1,'rr-researcher@example.test');
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count)
VALUES ('da100000-0000-0000-0000-000000000001','thesis','RR RECEIPT TEST',120);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due)
SELECT sr.request_id, f.fee_id, st.status_id, crdc.calc_fee(f.fee_id, sr.page_count)
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id IN (
  (SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian' AND option_code='LANG_AR'),
  (SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian' AND option_code='PLAG'))
JOIN crdc.request_statuses st ON st.code='PAYMENT_ORDER'
WHERE sr.work_title='RR RECEIPT TEST';
INSERT INTO crdc.payments(request_id,payment_order_no,amount,currency,channel)
SELECT sr.request_id,'RR-PO-1',(SELECT sum(amount_due) FROM crdc.request_items WHERE request_id=sr.request_id),'EGP','treasury'
FROM crdc.service_requests sr WHERE sr.work_title='RR RECEIPT TEST';
SELECT set_config('test.rr.payment',(SELECT payment_id::text FROM crdc.payments WHERE payment_order_no='RR-PO-1'),true);
UPDATE crdc.request_items SET payment_id=current_setting('test.rr.payment')::bigint
WHERE request_id=(SELECT request_id FROM crdc.payments WHERE payment_order_no='RR-PO-1');
-- The receipt-workflow guard only lets the RPCs move a receipt; this fixture puts it in review.
SET LOCAL session_replication_role = replica;
UPDATE crdc.payments SET receipt_status='pending_review', submitted_by_researcher_at=now() WHERE payment_order_no='RR-PO-1';
SET LOCAL session_replication_role = origin;
DELETE FROM crdc.notification_outbox;
CREATE TEMP TABLE rr_claim(outbox_id bigint, event text, service_ar text, service_en text, recipient text);
GRANT ALL ON rr_claim TO service_role;

-- The cashier rejects the receipt through the real RPC.
SELECT set_config('request.jwt.claims','{"sub":"da000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT crdc.reject_payment_receipt(current_setting('test.rr.payment')::bigint, 'RR blurred image of the receipt')$$,
  'the cashier rejects the receipt');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE event='RECEIPT_REJECTED'), 1, 'a rejection queues one email');
SELECT is((SELECT payment_id FROM crdc.notification_outbox), current_setting('test.rr.payment')::bigint, 'the email points at the payment');
SELECT ok(NOT EXISTS (SELECT 1 FROM crdc.notification_outbox o WHERE to_jsonb(o)::text LIKE '%blurred%'),
  'the rejection reason is not stored in the outbox');

SET LOCAL ROLE service_role;
INSERT INTO rr_claim SELECT outbox_id, event, service_ar, service_en, recipient FROM crdc.claim_status_emails(10);
RESET ROLE;
SELECT is((SELECT recipient FROM rr_claim), 'rr-researcher@example.test', 'the email goes to the researcher');
SELECT ok((SELECT service_ar LIKE '%، %' FROM rr_claim), 'the email names both services the payment covers');

-- Uploaded again and rejected again: a second email.
SET LOCAL session_replication_role = replica;
UPDATE crdc.payments SET receipt_status='pending_review' WHERE payment_order_no='RR-PO-1';
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT crdc.reject_payment_receipt(current_setting('test.rr.payment')::bigint, 'RR wrong amount');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE event='RECEIPT_REJECTED'), 2, 'each rejection sends its own email');

-- The outbox keeps exactly one source per row, and receipt emails only for payments.
SELECT throws_ok($$INSERT INTO crdc.notification_outbox(payment_id,item_id,request_id,event)
  SELECT p.payment_id, i.item_id, p.request_id, 'COMPLETED' FROM crdc.payments p JOIN crdc.request_items i ON i.payment_id=p.payment_id
  WHERE p.payment_order_no='RR-PO-1' LIMIT 1$$, '23514', NULL, 'a payment row must be a receipt email');
SELECT throws_ok($$INSERT INTO crdc.notification_outbox(item_id,request_id,event)
  SELECT i.item_id, i.request_id, 'RECEIPT_REJECTED' FROM crdc.request_items i WHERE i.payment_id=current_setting('test.rr.payment')::bigint LIMIT 1$$,
  '23514', NULL, 'a row needs a source');

-- Researchers still cannot read the outbox.
SELECT set_config('request.jwt.claims','{"sub":"da000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT count(*) FROM crdc.notification_outbox$$, '42501', NULL, 'a researcher cannot read the outbox');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
