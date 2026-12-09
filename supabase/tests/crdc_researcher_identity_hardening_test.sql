BEGIN;
select plan(12);

-- Synthetic identities: a researcher, and others to prove normalisation and audit behaviour.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('f1000000-0000-0000-0000-000000000001','authenticated','authenticated','ih-one@example.test','',now(),'{}','{}',now(),now()),
  ('f1000000-0000-0000-0000-000000000002','authenticated','authenticated','ih-two@example.test','',now(),'{}','{}',now(),now()),
  ('f1000000-0000-0000-0000-000000000003','authenticated','authenticated','ih-three@example.test','',now(),'{}','{}',now(),now());

-- Database-level normalisation still applies to every writer. Browser clients can no longer
-- insert into crdc.researchers (registration goes through the register-researcher edge function),
-- so these rows are written as the table owner.

-- 1) Arabic digits plus invisible marks are normalised
SELECT lives_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,national_id,degree_id,email)
    VALUES ('f1000000-0000-0000-0000-000000000001','IH One','egyptian',
            E'\u200f\u0662\u0669\u0660\u0660\u0661\u0660\u0661\u0660\u0661\u0660\u0662\u0661\u0660\u0661 ',1,'ih-one@example.test')$$,
  'registration with Arabic digits, a space and a hidden mark is accepted');
SELECT is((SELECT national_id FROM crdc.researchers WHERE auth_user_id='f1000000-0000-0000-0000-000000000001'),
  '29001010102101', 'the national ID is stored with Latin digits and without spaces or hidden marks');

-- 2) Extended Arabic-Indic digits (Persian) are normalised too
SELECT lives_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,national_id,degree_id,email)
    VALUES ('f1000000-0000-0000-0000-000000000003','IH Three','egyptian',E'\u06f3\u06f0\u06f3\u06f0\u06f5\u06f1\u06f5\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7',1,'ih-three@example.test')$$,
  'registration with Persian-style digits is accepted');
SELECT is((SELECT national_id FROM crdc.researchers WHERE auth_user_id='f1000000-0000-0000-0000-000000000003'),
  '30305151234567', 'Persian-style digits are stored as Latin digits');

-- 3) passport numbers are upper-cased and lose spaces
SELECT lives_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,nationality,passport_no,degree_id,email)
    VALUES ('f1000000-0000-0000-0000-000000000002','IH Two','foreign','Testland',' ab 123 456 ',1,'ih-two@example.test')$$,
  'passport registration with spaces and lower case is accepted');
SELECT is((SELECT passport_no FROM crdc.researchers WHERE auth_user_id='f1000000-0000-0000-0000-000000000002'),
  'AB123456', 'the passport number is stored upper-case without spaces');

-- 4) a signed-in researcher can no longer write to crdc.researchers directly, nor read plaintext identity values
SELECT set_config('request.jwt.claims','{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated","email":"ih-one@example.test"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,national_id,degree_id,email,identity_verified_at)
    VALUES ('f1000000-0000-0000-0000-000000000001','IH One','egyptian','29001010102101',1,'ih-one@example.test',now())$$,
  '42501'::text, NULL::text, 'a browser client cannot insert into crdc.researchers at all');
SELECT throws_ok(
  $$SELECT national_id FROM crdc.researchers$$,
  '42501'::text, NULL::text, 'a browser client cannot read the plaintext national ID');
RESET ROLE;

-- 5) a harmless profile edit leaves no audit row
SELECT set_config('request.jwt.claims','{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated","email":"ih-one@example.test"}',true);
SET LOCAL ROLE authenticated;
UPDATE crdc.researchers SET specialty='Updated specialty' WHERE auth_user_id='f1000000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is((SELECT count(*)::int FROM crdc.audit_log WHERE table_name='researchers'),
  0, 'a harmless profile edit is not audited');

-- 6) a server-side identity change is audited WITHOUT the number itself
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
UPDATE crdc.researchers SET national_id='29901019900001' WHERE auth_user_id='f1000000-0000-0000-0000-000000000001';
SELECT is((SELECT changed_columns FROM crdc.audit_log WHERE table_name='researchers' ORDER BY id DESC LIMIT 1),
  ARRAY['national_id']::text[], 'the audit row names the changed identity column');
SELECT is((SELECT (old_values->>'national_id') || '|' || (new_values->>'national_id') FROM crdc.audit_log WHERE table_name='researchers' ORDER BY id DESC LIMIT 1),
  '[redacted]|[redacted]', 'the audit row stores a placeholder instead of the numbers');
SELECT is((SELECT count(*)::int FROM crdc.audit_log
           WHERE table_name='researchers' AND (coalesce(old_values::text,'') || coalesce(new_values::text,'')) ~ '[0-9]{14}'),
  0, 'no 14-digit number appears anywhere in the researcher audit rows');

SELECT * FROM finish();
ROLLBACK;