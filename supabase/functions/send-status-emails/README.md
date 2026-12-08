# send-status-emails (prototype)

Emails a researcher when one of their service items reaches a status they must act on or are waiting for, or when the editorial decision on their paper is made:

| Status | Email |
|---|---|
| `PAYMENT_ORDER` | A payment order was issued: pay and upload the receipt (the service starts once the receipt is verified) |
| `REVISIONS` | The reviewer asked for revisions: read the notes |
| `COMPLETED` | The service is complete |
| `DELIVERED` | The outputs were delivered |
| Publication decision `accepted` | The paper was accepted for publication |
| Publication decision `rejected` | The editorial board's decision, worded neutrally |
| Receipt rejected by the treasury | The receipt was not accepted: read the reason in the portal and upload a valid one |

`SUBMITTED`, `PAID` and `IN_PROGRESS` send nothing, and neither do the publication decisions `pending` and `revisions` (a revisions request already arrives through the `REVISIONS` status). Decision emails wait 10 minutes before they can be sent, and a later decision supersedes an unsent earlier one, so a decision corrected right away (accepted → rejected) announces only the final one. One email per submission and outcome: a decision that moves away and back is not announced twice; an email that was skipped and never sent is queued again when its outcome returns. Once an email has gone out, a later different decision is announced too.

A receipt rejection queues one email per rejection, so a second rejection of a re-uploaded receipt sends a second email. The rejection reason is not stored in the outbox or in the email; the researcher reads it in the portal. If the payment covers several services, the email names all of them.

## How it works

1. A trigger on `crdc.request_status_history` (migration `20261128200000_crdc_status_email_outbox.sql`), one on `crdc.publication_submissions` decisions (`20261128230000_crdc_publication_decision_email.sql`) and one on receipt rejections in `crdc.payments` (`20261207190000_crdc_receipt_rejected_email.sql`) add a row to `crdc.notification_outbox` in the same transaction as the change. If the change rolls back, no email is queued. A queueing failure on a receipt rejection raises a warning and never blocks the cashier.
2. This function, called on a schedule with the shared secret `CRON_TOKEN` (see below), claims up to 20 pending rows (`crdc.claim_status_emails`), sends each through Resend, and records the result (`crdc.finish_status_email`).
3. An email not sent within 48 hours of the status change is skipped and never sent, so switching sending on late (or a long provider outage) does not deliver a burst of stale news. Skipped rows keep `skipped_at` and a reason in `last_error`.
4. A failed send is retried on a later run, up to 5 attempts. A row claimed but not finished for 10 minutes is claimable again. Delivery is at-least-once: a crash between sending and recording can repeat one email.

The outbox stores no address, name, title or note. The email contains the service name and request number only, and links to the portal; notes, amounts, rejection reasons and identity data stay behind sign-in. Only `service_role` can read the queue or call the two database functions.

## Authentication

The function does not use a Supabase JWT. Callers send `Authorization: Bearer <CRON_TOKEN>`, and the function compares it in constant time with the `CRON_TOKEN` secret. If `CRON_TOKEN` is missing or shorter than 32 characters, every call is refused with 403.

Because the token is not a JWT, the function must be deployed with `--no-verify-jwt`; otherwise the Supabase gateway rejects the call with 401 before it reaches the code. The `CRON_TOKEN` check is then the only protection, so keep the token secret and never commit it.

Generate a token that is not shown on screen or saved in shell history, for example `openssl rand -hex 32` (64 characters).

## Secrets

```bash
supabase secrets set --remote=<project-ref> \
  CRON_TOKEN=... RESEND_API_KEY=... \
  MAIL_FROM="CRDC <no-reply@your-verified-domain>" \
  PORTAL_URL=https://<portal-url> CENTER_EMAIL=<center address> \
  TEST_RECIPIENT=<team member's address>
supabase functions deploy send-status-emails --remote=<project-ref> --no-verify-jwt
```

| Secret | Purpose |
|---|---|
| `CRON_TOKEN` | Required. At least 32 characters. The scheduler sends it as the bearer token |
| `RESEND_API_KEY` | Required. Without it the function claims nothing |
| `MAIL_FROM` | Sender address, domain verified at the provider. `CRDC <onboarding@resend.dev>` works for trials |
| `PORTAL_URL` | Link in the email button and default source of the logos |
| `CENTER_EMAIL` | Contact address in the footer (still to be confirmed by the center) |
| `LOGO_BASE_URL` | Optional. Where `/brand/email/*.png` are served |
| `TEST_RECIPIENT` | Optional. When set, every email goes to this address with `[TEST]` in the subject |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by the Edge runtime. The API key is set by the account owner with `supabase secrets set`; it is never committed or put in frontend code. Deploying to `sams-dev` needs the project owner's approval.

With `TEST_RECIPIENT` set, synthetic data never reaches anyone else. Remove it only for production. With `PORTAL_URL=http://localhost:5173` the logos in the email appear broken, because mail clients cannot reach your machine.

## Scheduling (pg_cron + pg_net)

The function runs only when something calls it. Store the token in the Vault once, then schedule a call every minute, so an email arrives about a minute after the status change or rejection.

```sql
create extension if not exists pg_net with schema extensions;

-- Run once. Paste the real token in place of the placeholder, then clear the SQL editor.
-- Named arguments keep the value and the name from being swapped.
select vault.create_secret(new_secret := 'PASTE_CRON_TOKEN_HERE', new_name := 'cron_token');

select cron.schedule(
  'send-status-emails',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/send-status-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'cron_token'
      )
    ),
    body := '{}'::jsonb
  );
  $$
);
```

The Vault value must be the same string as the `CRON_TOKEN` secret. Check the stored secret without revealing it:

```sql
select name, length(decrypted_secret) as len
from vault.decrypted_secrets
where name = 'cron_token';
```

To rotate the token, set a new `CRON_TOKEN` secret and update the Vault entry with `vault.update_secret`, using named arguments.

### Checking that it works

`succeeded` in `cron.job_run_details` only means the HTTP request was sent. Check the function's actual reply:

```sql
select status_code, left(content::text, 150) as body, created
from net._http_response
order by created desc
limit 3;
```

Expect `200` and a body with `claimed`, `sent` and `failed`. A `401` means the function was deployed without `--no-verify-jwt`; a `403` means `CRON_TOKEN` is missing, shorter than 32 characters, or different from the Vault value; a `503` means one of the required secrets is not set.

To check one email, look at its outbox row (`sent_at`, `attempts`, `last_error`):

```sql
select outbox_id, event, sent_at, attempts, last_error
from crdc.notification_outbox
order by outbox_id desc
limit 5;
```

## Trying it

1. Apply the migrations to the test project (`supabase db push --remote`).
2. Reject a receipt as a cashier or admin for a test request.
3. Within a minute the row appears in the outbox as `RECEIPT_REJECTED` and the `[TEST]` email reaches `TEST_RECIPIENT`.

## Before production

- [ ] Center approves the sender address (`crdc-2@` and `crdc@` both appear today), the email text and the portal URL.
- [ ] Sender domain verified at the provider (SPF/DKIM), or the academy's SMTP used instead.
- [ ] Opt-out setting in the researcher profile (needs a column, grant and the profile-edit trigger updated).
- [x] Schedule the function (pg_cron + pg_net, every minute, `CRON_TOKEN` from the Vault).
- [x] A rejected receipt also emails the researcher (migration `20261207190000`).
- [ ] Repeat the migration, secrets, deploy and schedule on the production project, and remove `TEST_RECIPIENT` there.
- [ ] Privacy notice mentions status emails.
- [ ] Center approves using its seal and the academy logo in the email header. The PNGs are in
      `CRDC/researcher-portal/public/brand/email/` (112 px, shown at 48 px) and load from `PORTAL_URL`
      (or `LOGO_BASE_URL`); clients that block images show the text header instead.
      Known limitation, accepted: the Gmail Android app in dark mode inverts the logo images. Light mode,
      Gmail web and Outlook show them as designed.