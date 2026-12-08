# send-status-emails (prototype)

Emails a researcher when one of their service items reaches a status they must act on or are waiting for, or when the editorial decision on their paper is made:

| Status | Email |
|---|---|
| `PAYMENT_ORDER` | A payment order was issued: pay and upload the receipt |
| `REVISIONS` | The reviewer asked for revisions: read the notes |
| `COMPLETED` | The service is complete |
| `DELIVERED` | The outputs were delivered |
| Publication decision `accepted` | The paper was accepted for publication |
| Publication decision `rejected` | The editorial board's decision, worded neutrally |
| Receipt rejected by the treasury | The receipt was not accepted: read the reason in the portal and upload a valid one |

`SUBMITTED`, `PAID` and `IN_PROGRESS` send nothing, and neither do the publication decisions `pending` and `revisions` (a revisions request already arrives through the `REVISIONS` status). Decision emails wait 10 minutes before they can be sent, and a later decision supersedes an unsent earlier one, so a decision corrected right away (accepted → rejected) announces only the final one. One email per submission and outcome: a decision that moves away and back is not announced twice; an email that was skipped and never sent is queued again when its outcome returns. Once an email has gone out, a later different decision is announced too.

## How it works

1. A trigger on `crdc.request_status_history` (migration `20261128200000_crdc_status_email_outbox.sql`), one on `crdc.publication_submissions` decisions (`20261128230000_crdc_publication_decision_email.sql`) and one on receipt rejections in `crdc.payments` (`20261207190000_crdc_receipt_rejected_email.sql`), add a row to `crdc.notification_outbox` in the same transaction as the status change. If the change rolls back, no email is queued.
2. This function, called on a schedule with the service role key, claims up to 20 pending rows (`crdc.claim_status_emails`), sends each through Resend, and records the result (`crdc.finish_status_email`).
3. An email not sent within 48 hours of the status change is skipped and never sent, so switching sending on late (or a long provider outage) does not deliver a burst of stale news. Skipped rows keep `skipped_at` and a reason in `last_error`.
4. A failed send is retried on a later run, up to 5 attempts. A row claimed but not finished for 10 minutes is claimable again. Delivery is at-least-once: a crash between sending and recording can repeat one email.

The outbox stores no address, name, title or note. The email contains the service name and request number only, and links to the portal; notes, amounts and identity data stay behind sign-in. Only `service_role` can read the queue or call the two functions.

## Trying it with a team address

```bash
supabase secrets set RESEND_API_KEY=... MAIL_FROM="CRDC <no-reply@your-verified-domain>" \
  PORTAL_URL=https://<portal-url> CENTER_EMAIL=<center address> TEST_RECIPIENT=<team member's address>
supabase functions deploy send-status-emails
curl -X POST "$SUPABASE_URL/functions/v1/send-status-emails" -H "Authorization: Bearer $SERVICE_ROLE_KEY"
```

With `TEST_RECIPIENT` set, every email goes to that address with `[TEST]` in the subject, so synthetic data never reaches anyone else. Remove it only for production.

The API key is set by the account owner with `supabase secrets set`; it is never committed or put in frontend code. Deploying to `sams-dev` needs the project owner's approval.

## Before production

- [ ] Center approves the sender address (`crdc-2@` and `crdc@` both appear today), the email text and the portal URL.
- [ ] Sender domain verified at the provider (SPF/DKIM), or the academy's SMTP used instead.
- [ ] Opt-out setting in the researcher profile (needs a column, grant and the profile-edit trigger updated).
- [ ] Schedule the function (pg_cron + pg_net, or a scheduled invocation) and decide the interval.
- [ ] Decide whether a rejected receipt should also email (it does not add a status history row today).
- [ ] Privacy notice mentions status emails.
- [ ] Center approves using its seal and the academy logo in the email header. The PNGs are in
      `CRDC/researcher-portal/public/brand/email/` (112 px, shown at 48 px) and load from `PORTAL_URL`
      (or `LOGO_BASE_URL`); clients that block images show the text header instead.
      Known limitation, accepted: the Gmail Android app in dark mode inverts the logo images. Light mode,
      Gmail web and Outlook show them as designed.
