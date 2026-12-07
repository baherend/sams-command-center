BEGIN;
select plan(11);

-- Synthetic identities: a researcher, and a second one to prove the audit ignores harmless edits.
INSERT INTO auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
  ('f1000000-0000-0000-0000-000000000001','authenticated','authenticated','ih-one@example.test','',now(),'{}','{}',now(),now()),
  ('f1000000-0000-0000-0000-000000000002','authenticated','authenticated','ih-two@example.test','',now(),'{}','{}',now(),now()),
  ('f1000000-0000-0000-0000-000000000003','authenticated','authenticated','ih-three@example.test','',now(),'{}','{}',now(),now());

-- A researcher registers: the sign-in context is a plain authenticated user.
SELECT set_config('request.jwt.claims','{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated","email":"ih-one@example.test"}',true);
SET LOCAL ROLE authenticated;

-- 1) a researcher cannot mark themself as identity-verified at registration
SELECT throws_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,national_id,degree_id,email,identity_verified_at)
    VALUES ('f1000000-0000-0000-0000-000000000001','IH One','egyptian','29001010102101',1,'ih-one@example.test',now())$$,
  '42501'::text, 'Identity verification is recorded by the server only'::text, 'a researcher cannot set identity_verified_at when registering');

-- 2) a normal registration still works, and Arabic digits plus invisible marks are normalised
SELECT lives_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,national_id,degree_id,email)
    VALUES ('f1000000-0000-0000-0000-000000000001','IH One','egyptian',
            E'\u200f٢٩٠٠١٠١٠١٠٢١٠١ ',1,'ih-one@example.test')$$,
  'registration with Arabic digits, a space and a hidden mark is accepted');
SELECT is((SELECT national_id FROM crdc.researchers WHERE auth_user_id='f1000000-0000-0000-0000-000000000001'),
  '29001010102101', 'the national ID is stored with Latin digits and without spaces or hidden marks');

-- 3) Extended Arabic-Indic digits (Persian) are normalised too
SELECT set_config('request.jwt.claims','{"sub":"f1000000-0000-0000-0000-000000000003","role":"authenticated","email":"ih-three@example.test"}',true);
SELECT lives_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,national_id,degree_id,email)
    VALUES ('f1000000-0000-0000-0000-000000000003','IH Three','egyptian','۳۰۳۰۵۱۵۱۲۳۴۵۶۷',1,'ih-three@example.test')$$,
  'registration with Persian-style digits is accepted');
SELECT is((SELECT national_id FROM crdc.researchers WHERE auth_user_id='f1000000-0000-0000-0000-000000000003'),
  '30305151234567', 'Persian-style digits are stored as Latin digits');

-- 4) passport numbers are upper-cased and lose spaces
SELECT set_config('request.jwt.claims','{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated","email":"ih-two@example.test"}',true);
SELECT lives_ok(
  $$INSERT INTO crdc.researchers(auth_user_id,full_name,applicant_type,nationality,passport_no,degree_id,email)
    VALUES ('f1000000-0000-0000-0000-000000000002','IH Two','foreign','Testland',' ab 123 456 ',1,'ih-two@example.test')$$,
  'passport registration with spaces and lower case is accepted');
SELECT is((SELECT passport_no FROM crdc.researchers WHERE auth_user_id='f1000000-0000-0000-0000-000000000002'),
  'AB123456', 'the passport number is stored upper-case without spaces');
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
