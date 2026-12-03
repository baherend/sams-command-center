BEGIN;
select plan(4);

-- The "not in the future" rule for a payment date follows the Cairo calendar, whatever the
-- database session's own time zone is. The session zone is set so that its calendar date
-- always differs from the Cairo date, which makes the check independent of the time of day.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('d6000000-0000-0000-0000-000000000001','authenticated','authenticated','cd-researcher@example.test','',now(),'{}','{}',now(),now()),
  ('d6000000-0000-0000-0000-000000000101','authenticated','authenticated','cd-cashier@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email) VALUES
  ('d6100000-0000-0000-0000-000000000001','d6000000-0000-0000-0000-000000000001','CD Researcher','egyptian','29001010102102',1,'cd-researcher@example.test');
INSERT INTO crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active) VALUES
  ('d6200000-0000-0000-0000-000000000101','d6000000-0000-0000-0000-000000000101','CD Cashier','cashier',true);
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count)
VALUES ('d6100000-0000-0000-0000-000000000001','paper','CD DATE TEST',20);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due)
SELECT sr.request_id,f.fee_id,st.status_id,crdc.calc_fee(f.fee_id,sr.page_count)
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id=(SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian')
JOIN crdc.request_statuses st ON st.code='SUBMITTED'
WHERE sr.work_title='CD DATE TEST';
SELECT set_config('test.cd.request',(SELECT request_id::text FROM crdc.service_requests WHERE work_title='CD DATE TEST'),true);

SELECT set_config('request.jwt.claims','{"sub":"d6000000-0000-0000-0000-000000000101","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT crdc.issue_payment_order(current_setting('test.cd.request')::bigint);
RESET ROLE;

SELECT set_config('test.cd.payment',(SELECT payment_id::text FROM crdc.payments WHERE request_id=current_setting('test.cd.request')::bigint),true);
SELECT set_config('test.cd.path','d6000000-0000-0000-0000-000000000001/'||current_setting('test.cd.request')||'/'||current_setting('test.cd.payment')||'/d6300000-0000-0000-0000-000000000001.pdf',true);
INSERT INTO storage.objects(bucket_id,name,metadata)
VALUES ('payment-receipts',current_setting('test.cd.path'),'{"mimetype":"application/pdf","size":1024}'::jsonb);

SELECT set_config('test.cd.today',((now() AT TIME ZONE 'Africa/Cairo')::date)::text,true);
SELECT set_config('TimeZone',
  CASE WHEN extract(hour FROM now() AT TIME ZONE 'Africa/Cairo') < 13 THEN 'Pacific/Midway' ELSE 'Pacific/Kiritimati' END,
  true);

SELECT isnt(current_date::text, current_setting('test.cd.today'),
  'setup: the session calendar date differs from the Cairo date');

SELECT set_config('request.jwt.claims','{"sub":"d6000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;

-- tomorrow in Cairo is in the future
SELECT throws_ok(
  $$SELECT crdc.submit_payment_receipt(current_setting('test.cd.payment')::bigint,'treasury'::text,'CD-RECEIPT-1'::text,(current_setting('test.cd.today')::date + 1),current_setting('test.cd.path')::text)$$,
  '23514'::text,NULL::text,'a payment date after today in Cairo is rejected');

-- today in Cairo is valid
SELECT lives_ok(
  $$SELECT crdc.submit_payment_receipt(current_setting('test.cd.payment')::bigint,'treasury'::text,'CD-RECEIPT-2'::text,current_setting('test.cd.today')::date,current_setting('test.cd.path')::text)$$,
  'a payment date equal to today in Cairo is accepted');
RESET ROLE;

SELECT is((SELECT paid_at::text FROM crdc.payments WHERE payment_id=current_setting('test.cd.payment')::bigint),
  current_setting('test.cd.today'),'the accepted payment date is stored');

SELECT * FROM finish();
ROLLBACK;
