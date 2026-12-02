begin;
select plan(8);

INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('aa000000-0000-0000-0000-000000000001','authenticated','authenticated','dep-admin@example.test','',now(),'{}','{}',now(),now());
insert into crdc.staff_users(staff_id,auth_user_id,full_name,role,is_active)
values ('aa200000-0000-0000-0000-000000000001','aa000000-0000-0000-0000-000000000001','Dep Admin','admin',true);
insert into crdc.researchers(researcher_id,full_name,applicant_type,nationality,passport_no,email)
values ('aa100000-0000-0000-0000-000000000001','Dep Researcher','foreign','Test','P0000001','dep-r@example.test');
insert into crdc.service_requests(researcher_id,work_type,work_title,page_count)
values ('aa100000-0000-0000-0000-000000000001','paper','DEP REPRO',60);
insert into crdc.payments(request_id,payment_order_no,amount,currency,channel,receipt_status,receipt_no,paid_at,verified_at,verified_by_staff_id)
select request_id,'DEP-ORDER',1300,'USD','bank','verified','DEP-RCPT',current_date,now(),'aa200000-0000-0000-0000-000000000001'
from crdc.service_requests where work_title='DEP REPRO';
insert into crdc.request_items(request_id,fee_id,status_id,amount_due,payment_id)
select sr.request_id,f.fee_id,1,crdc.calc_fee(f.fee_id,sr.page_count),p.payment_id
from crdc.service_requests sr
join crdc.payments p using(request_id)
join crdc.fee_schedule f on f.applicant_type='foreign' and f.option_code in ('PUB_ARBITRATION','PUB_PUBLISH')
where sr.work_title='DEP REPRO';

select set_config('dep.arb',(select i.item_id::text from crdc.request_items i join crdc.fee_schedule f using(fee_id) join crdc.service_requests sr using(request_id) where sr.work_title='DEP REPRO' and f.option_code='PUB_ARBITRATION'),true);
select set_config('dep.pub',(select i.item_id::text from crdc.request_items i join crdc.fee_schedule f using(fee_id) join crdc.service_requests sr using(request_id) where sr.work_title='DEP REPRO' and f.option_code='PUB_PUBLISH'),true);

-- Both items reach PAID together (one payment). PAID is normally written by receipt approval,
-- so the setup writes the resulting history rows directly.
insert into crdc.request_status_history(item_id,status_id,changed_at,changed_by)
values (current_setting('dep.arb')::bigint,2,clock_timestamp(),'aa200000-0000-0000-0000-000000000001'),
       (current_setting('dep.pub')::bigint,2,clock_timestamp(),'aa200000-0000-0000-0000-000000000001'),
       (current_setting('dep.arb')::bigint,3,clock_timestamp(),'aa200000-0000-0000-0000-000000000001'),
       (current_setting('dep.pub')::bigint,3,clock_timestamp(),'aa200000-0000-0000-0000-000000000001');

-- A second request where publishing is requested alone (no arbitration item).
insert into crdc.service_requests(researcher_id,work_type,work_title,page_count)
values ('aa100000-0000-0000-0000-000000000001','paper','DEP ALONE',20);
insert into crdc.payments(request_id,payment_order_no,amount,currency,channel,receipt_status,receipt_no,paid_at,verified_at,verified_by_staff_id)
select request_id,'DEP-ORDER-2',400,'USD','bank','verified','DEP-RCPT-2',current_date,now(),'aa200000-0000-0000-0000-000000000001'
from crdc.service_requests where work_title='DEP ALONE';
insert into crdc.request_items(request_id,fee_id,status_id,amount_due,payment_id)
select sr.request_id,f.fee_id,1,crdc.calc_fee(f.fee_id,sr.page_count),p.payment_id
from crdc.service_requests sr join crdc.payments p using(request_id)
join crdc.fee_schedule f on f.applicant_type='foreign' and f.option_code='PUB_PUBLISH'
where sr.work_title='DEP ALONE';
select set_config('dep.alone',(select i.item_id::text from crdc.request_items i join crdc.service_requests sr using(request_id) where sr.work_title='DEP ALONE'),true);
insert into crdc.request_status_history(item_id,status_id,changed_at,changed_by)
values (current_setting('dep.alone')::bigint,2,clock_timestamp(),'aa200000-0000-0000-0000-000000000001'),
       (current_setting('dep.alone')::bigint,3,clock_timestamp(),'aa200000-0000-0000-0000-000000000001');


select is((select count(*)::int from crdc.request_items i join crdc.request_statuses s using(status_id) where i.item_id in (current_setting('dep.arb')::bigint,current_setting('dep.pub')::bigint) and s.code='PAID'),
  2, 'setup: arbitration and publishing are both PAID');

select set_config('request.jwt.claims','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
set local role authenticated;

-- DESIRED: publishing must not start while arbitration is only PAID
select throws_ok($$select crdc.set_request_item_status(current_setting('dep.pub')::bigint,'IN_PROGRESS',null)$$,
  '23514'::text, NULL::text, 'publishing cannot start before arbitration is completed');
select is((select s.code from crdc.request_items i join crdc.request_statuses s using(status_id) where i.item_id=current_setting('dep.pub')::bigint),
  'PAID', 'publishing item is still PAID after the attempt');
-- arbitration must still start normally
select lives_ok($$select crdc.set_request_item_status(current_setting('dep.arb')::bigint,'IN_PROGRESS',null)$$,
  'arbitration can start normally');
select is((select s.code from crdc.request_items i join crdc.request_statuses s using(status_id) where i.item_id=current_setting('dep.arb')::bigint),
  'IN_PROGRESS', 'arbitration item is IN_PROGRESS');

-- publishing requested alone is independent of any arbitration
select lives_ok($$select crdc.set_request_item_status(current_setting('dep.alone')::bigint,'IN_PROGRESS',null)$$,
  'publishing requested alone can start without arbitration');

-- once arbitration is COMPLETED, publishing in the same request can start
select lives_ok($$select crdc.set_request_item_status(current_setting('dep.arb')::bigint,'COMPLETED',null)$$,
  'arbitration can be completed');
select lives_ok($$select crdc.set_request_item_status(current_setting('dep.pub')::bigint,'IN_PROGRESS',null)$$,
  'publishing can start after arbitration is completed');

select * from finish();
rollback;
