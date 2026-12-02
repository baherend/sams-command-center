BEGIN;
select plan(5);

-- Synthetic identities: one Egyptian researcher and one cashier.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('d5000000-0000-0000-0000-000000000001','authenticated','authenticated','pd-researcher@example.test','',now(),'{}','{}',now(),now()),
  ('d5000000-0000-0000-0000-000000000101','authenticated','authenticated','pd-cashier@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email) VALUES
  ('d5100000-0000-0000-0000-000000000001','d5000000-0000-0000-0000-000000000001','PD Researcher','egyptian','29001010102101',1,'pd-researcher@example.test');
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active) VALUES
  ('d5200000-0000-0000-0000-000000000101','d5000000-0000-0000-0000-000000000101','PD Cashier','cashier',true);
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count)
VALUES ('d5100000-0000-0000-0000-000000000001','paper','PD DATE TEST',20);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due)
SELECT sr.request_id,f.fee_id,st.status_id,crdc.calc_fee(f.fee_id,sr.page_count)
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id=(SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian')
JOIN crdc.request_statuses st ON st.code='SUBMITTED'
WHERE sr.work_title='PD DATE TEST';
SELECT set_config('test.pd.request',(SELECT request_id::text FROM crdc.service_requests WHERE work_title='PD DATE TEST'),true);

-- Real path: staff issue the payment order (records the PAYMENT_ORDER event).
SELECT set_config('request.jwt.claims','{"sub":"d5000000-0000-0000-0000-000000000101","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT crdc.issue_payment_order(current_setting('test.pd.request')::bigint);
RESET ROLE;

SELECT set_config('test.pd.payment',(SELECT payment_id::text FROM crdc.payments WHERE request_id=current_setting('test.pd.request')::bigint),true);
SELECT set_config('test.pd.path','d5000000-0000-0000-0000-000000000001/'||current_setting('test.pd.request')||'/'||current_setting('test.pd.payment')||'/d5300000-0000-0000-0000-000000000001.pdf',true);
INSERT INTO storage.objects(bucket_id,name,metadata)
VALUES ('payment-receipts',current_setting('test.pd.path'),'{"mimetype":"application/pdf","size":1024}'::jsonb);

-- Make the order three days old so "today" and "yesterday" are valid payment dates.
UPDATE crdc.request_status_history h SET changed_at = h.changed_at - interval '3 days'
WHERE h.status_id=(SELECT status_id FROM crdc.request_statuses WHERE code='PAYMENT_ORDER')
  AND h.item_id IN (SELECT item_id FROM crdc.request_items WHERE request_id=current_setting('test.pd.request')::bigint);
SELECT set_config('test.pd.order_date',(SELECT ((min(h.changed_at) AT TIME ZONE 'Africa/Cairo')::date)::text
  FROM crdc.request_status_history h JOIN crdc.request_items i USING(item_id)
  WHERE i.request_id=current_setting('test.pd.request')::bigint
    AND h.status_id=(SELECT status_id FROM crdc.request_statuses WHERE code='PAYMENT_ORDER')),true);

SELECT ok(current_setting('test.pd.order_date')::date < current_date,
  'setup: the payment order was issued before today');

SELECT set_config('request.jwt.claims','{"sub":"d5000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;

-- DESIRED: a payment date earlier than the order date is rejected
SELECT throws_ok(
  $$SELECT crdc.submit_payment_receipt(current_setting('test.pd.payment')::bigint,'treasury'::text,'PD-RECEIPT-1'::text,(current_setting('test.pd.order_date')::date - 1),current_setting('test.pd.path')::text)$$,
  '23514'::text,NULL::text,'payment date before the payment order date is rejected');
RESET ROLE;
SELECT is((SELECT paid_at::text FROM crdc.payments WHERE payment_id=current_setting('test.pd.payment')::bigint),
  NULL::text,'the rejected attempt left no payment date on the payment');

SET LOCAL ROLE authenticated;
-- the order date itself is valid (same-day payment)
SELECT lives_ok(
  $$SELECT crdc.submit_payment_receipt(current_setting('test.pd.payment')::bigint,'treasury'::text,'PD-RECEIPT-2'::text,current_setting('test.pd.order_date')::date,current_setting('test.pd.path')::text)$$,
  'payment date equal to the payment order date is accepted');
RESET ROLE;
SELECT is((SELECT paid_at::text FROM crdc.payments WHERE payment_id=current_setting('test.pd.payment')::bigint),
  current_setting('test.pd.order_date'),'the accepted payment date is stored');

SELECT * FROM finish();
ROLLBACK;
