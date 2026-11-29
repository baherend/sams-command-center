BEGIN;
select plan(19);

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

CREATE TEMP TABLE r7_ids(outbox_id bigint);
GRANT ALL ON r7_ids TO service_role;

SELECT is((SELECT count(*)::int FROM crdc.notification_outbox), 0, 'a new submission (pending) sends nothing');

UPDATE crdc.publication_submissions SET decision='revisions' WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox), 0, 'a revisions decision sends nothing here');

SELECT throws_ok($$UPDATE crdc.publication_submissions SET decision=NULL WHERE item_id=current_setting('test.r7.item')::bigint$$,
  '23502', NULL, 'a NULL decision is rejected by the table');
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox), 0, 'and queues nothing');

UPDATE crdc.publication_submissions SET decision='accepted', accepted_at=current_date WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT event FROM crdc.notification_outbox), 'PUB_ACCEPTED', 'acceptance queues one email');
SELECT ok((SELECT history_id IS NULL AND submission_id IS NOT NULL
                  AND request_id=(SELECT request_id FROM crdc.request_items WHERE item_id=current_setting('test.r7.item')::bigint)
           FROM crdc.notification_outbox), 'the email points at the submission and its request');

UPDATE crdc.publication_submissions SET decision='accepted' WHERE item_id=current_setting('test.r7.item')::bigint;
UPDATE crdc.publication_submissions SET paper_language='en' WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox), 1, 'saving the same decision or other fields sends nothing new');

UPDATE crdc.publication_submissions SET decision='revisions', accepted_at=NULL WHERE item_id=current_setting('test.r7.item')::bigint;
UPDATE crdc.publication_submissions SET decision='accepted', accepted_at=current_date WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE event='PUB_ACCEPTED'), 1, 'accepted -> revisions -> accepted queues one email');

-- 10-minute wait for decision emails
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*)::int FROM crdc.claim_status_emails(10)), 0, 'a decision email is not sent in its first 10 minutes');
RESET ROLE;

-- A later decision supersedes an unsent earlier one
UPDATE crdc.publication_submissions SET decision='rejected', accepted_at=NULL WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE event='PUB_REJECTED' AND skipped_at IS NULL), 1, 'rejection queues its own email');
SELECT ok((SELECT skipped_at IS NOT NULL AND last_error LIKE 'Superseded by a later decision:%'
           FROM crdc.notification_outbox WHERE event='PUB_ACCEPTED'), 'the unsent acceptance is superseded');

UPDATE crdc.notification_outbox SET created_at = now() - interval '11 minutes';
SET LOCAL ROLE service_role;
INSERT INTO r7_ids SELECT outbox_id FROM crdc.claim_status_emails(10);
RESET ROLE;
SELECT is((SELECT event FROM crdc.notification_outbox WHERE outbox_id=(SELECT outbox_id FROM r7_ids)), 'PUB_REJECTED',
  'after 10 minutes only the current decision is claimed');

-- A skipped (never sent) email for the same outcome is queued again
UPDATE crdc.publication_submissions SET decision='accepted', accepted_at=current_date WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT ok((SELECT skipped_at IS NULL AND attempts = 0 AND created_at = now() FROM crdc.notification_outbox WHERE event='PUB_ACCEPTED'),
  'returning to accepted re-queues the skipped acceptance');

-- Once sent, the same outcome is not announced again
SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT crdc.finish_status_email((SELECT outbox_id FROM r7_ids))$$, 'the rejection email is recorded as sent');
RESET ROLE;
UPDATE crdc.publication_submissions SET decision='rejected', accepted_at=NULL WHERE item_id=current_setting('test.r7.item')::bigint;
SELECT is((SELECT count(*)::int FROM crdc.notification_outbox WHERE event='PUB_REJECTED'), 1, 'a sent rejection is not queued again');

SELECT throws_ok(
  $$INSERT INTO crdc.notification_outbox(item_id,request_id,event) SELECT item_id,request_id,'REVISIONS' FROM crdc.request_items WHERE item_id=current_setting('test.r7.item')::bigint$$,
  '23514', NULL, 'an outbox row needs exactly one source');

-- A decision email older than 48 hours is never claimed
DELETE FROM crdc.notification_outbox;
UPDATE crdc.publication_submissions SET decision='revisions', accepted_at=NULL WHERE item_id=current_setting('test.r7.item')::bigint;
UPDATE crdc.publication_submissions SET decision='accepted', accepted_at=current_date WHERE item_id=current_setting('test.r7.item')::bigint;
UPDATE crdc.notification_outbox SET created_at = now() - interval '49 hours';
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*)::int FROM crdc.claim_status_emails(10)), 0, 'a decision email older than 48 hours is not claimed');
RESET ROLE;

-- A queueing failure never blocks the editorial decision
DELETE FROM crdc.notification_outbox;
ALTER TABLE crdc.notification_outbox ADD CONSTRAINT r7_force_failure CHECK (event <> 'PUB_ACCEPTED');
SELECT lives_ok($$UPDATE crdc.publication_submissions SET decision='accepted', accepted_at=current_date WHERE item_id=current_setting('test.r7.item')::bigint$$,
  'the decision is saved even when queueing its email fails');
SELECT is((SELECT decision FROM crdc.publication_submissions WHERE item_id=current_setting('test.r7.item')::bigint), 'accepted', 'and the decision stands');
ALTER TABLE crdc.notification_outbox DROP CONSTRAINT r7_force_failure;

SELECT * FROM finish();
ROLLBACK;
