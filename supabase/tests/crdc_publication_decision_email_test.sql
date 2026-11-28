BEGIN;
select plan(10);

-- Synthetic researcher with one publication (PUB) item and its submission record.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('d7000000-0000-0000-0000-000000000001','authenticated','authenticated','r7-researcher@example.test','',now(),'{}','{}',now(),now());
INSERT INTO crdc.researchers(researcher_id,auth_user_id,full_name,applicant_type,national_id,degree_id,email)
VALUES ('d7100000-0000-0000-0000-000000000001','d7000000-0000-0000-0000-000000000001','R7 Synthetic Researcher','egyptian','29001010107001',1,'r7-researcher@example.test');
INSERT INTO crdc.service_requests(researcher_id,work_type,work_title,page_count)
VALUES ('d7100000-0000-0000-0000-000000000001','paper','R7 PUBLICATION TEST',20);
INSERT INTO crdc.request_items(request_id,fee_id,status_id,amount_due)
SELECT sr.request_id,f.fee_id,st.status_id,crdc.calc_fee(f.fee_id,sr.page_count)
FROM crdc.service_requests sr
JOIN crdc.fee_schedule f ON f.fee_id=(SELECT min(fee_id) FROM crdc.fee_schedule WHERE applicant_type='egyptian' AND service_id=1)
JOIN crdc.request_statuses st ON st.code='IN_PROGRESS'
WHERE sr.work_title='R7 PUBLICATION TEST';
SELECT set_config('test.r7.item',(SELECT i.item_id::text FROM crdc.request_items i JOIN crdc.service_requests sr USING(request_id) WHERE sr.work_title='R7 PUBLICATION TEST'),true);
DELETE FROM crdc.notification_outbox;
INSERT INTO crdc.publication_submissions(item_id,journal_id,paper_language)
SELECT current_setting('test.r7.item')::bigint, (SELECT min(journal_id) FROM crdc.journals), 'ar';

SELECT is((SELECT count(*)::int FROM crdc.notification_outbox), 0, 'a new submission (pending) sends nothing');

UPDATE crdc.publication_submissions SET decision='revisions' WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox), 0, 'a revisions decision sends nothing here');

UPDATE crdc.publication_submissions SET decision='accepted', accepted_at=current_date WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT event FROM crdc.notification_outbox), 'PUB_ACCEPTED', 'acceptance queues one email');
SELECT ok((SELECT history_id IS NULL AND submission_id IS NOT NULL
                  AND request_id=(SELECT request_id FROM crdc.request_items WHERE item_id=current_setting('test.r7.item')::bigint)
           FROM crdc.notification_outbox), 'the email points at the submission and its request');

UPDATE crdc.publication_submissions SET paper_language='en' WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox), 1, 'editing other fields sends nothing');

UPDATE crdc.publication_submissions SET decision='revisions', accepted_at=NULL WHERE item_id=current_setting('test.r7.item')::bigint;
UPDATE crdc.publication_submissions SET decision='accepted', accepted_at=current_date WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE event='PUB_ACCEPTED'), 1, 'acceptance is not announced twice');

UPDATE crdc.publication_submissions SET decision='rejected', accepted_at=NULL WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE event='PUB_REJECTED'), 1, 'rejection queues its own email');

SELECT throws_ok(
  $$INSERT INTO crdc.notification_outbox(item_id,request_id,event) SELECT item_id,request_id,'REVISIONS' FROM crdc.request_items WHERE item_id=current_setting('test.r7.item')::bigint$$,
  '23514', NULL, 'an outbox row needs exactly one source');

-- The existing sender path handles the new events.
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*)::int FROM crdc.claim_status_emails(10)), 2, 'both publication emails are claimable');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE claimed_at IS NOT NULL AND attempts=1), 2, 'and were claimed once each');

SELECT * FROM finish();
ROLLBACK;
