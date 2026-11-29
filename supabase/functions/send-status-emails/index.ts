// Sends queued status-change emails (crdc.notification_outbox) through Resend.
//
// Invoke on a schedule (every minute or two) with the service_role key, e.g. from pg_cron + pg_net
// or a Supabase scheduled function. Each run claims up to BATCH emails, sends them, and records the
// result; failures are retried up to 5 times by the database. Delivery is at-least-once: if the
// function stops after the provider accepted an email but before it is marked sent, it can be sent
// again after 10 minutes.
//
// Secrets (supabase secrets set ...):
//   RESEND_API_KEY   required; without it the function refuses to run and claims nothing
//   MAIL_FROM        e.g. "CRDC <no-reply@your-domain>" (domain verified at the provider)
//   PORTAL_URL       link in the email button
//   CENTER_EMAIL     contact address in the footer (still to be confirmed by the center)
//   LOGO_BASE_URL    optional; where /brand/email/*.png are served (defaults to PORTAL_URL)
//   TEST_RECIPIENT   optional; when set, EVERY email goes to this address instead of the researcher
//                    and the subject starts with [TEST]. Use it for trials with a team address.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the Edge runtime.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { isStatusEvent, renderStatusEmail, type StatusEvent } from './templates.ts'

const BATCH = 20
const RESEND_URL = Deno.env.get('RESEND_API_URL') ?? 'https://api.resend.com/emails' // overridable for local tests

type Claimed = {
  outbox_id: number; event: StatusEvent; request_id: number; recipient: string
  service_ar: string; service_en: string | null; attempts: number
}

function callerRole(req: Request): string | null {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof json.role === 'string' ? json.role : null
  } catch {
    return null
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  // The gateway verifies the JWT; only the service role may drain the queue.
  if (callerRole(req) !== 'service_role') return json(403, { error: 'service_role required' })

  const apiKey = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('MAIL_FROM')
  const portalUrl = Deno.env.get('PORTAL_URL')
  const centerEmail = Deno.env.get('CENTER_EMAIL')
  if (!apiKey || !from || !portalUrl || !centerEmail) {
    return json(503, { error: 'RESEND_API_KEY, MAIL_FROM, PORTAL_URL and CENTER_EMAIL must be set' })
  }
  const testRecipient = Deno.env.get('TEST_RECIPIENT')?.trim() || null
  // Logos are served with the portal (public/brand/email); override if they are hosted elsewhere.
  const logoBase = (Deno.env.get('LOGO_BASE_URL') ?? portalUrl).replace(/\/+$/, '')

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: 'crdc' },
  })
  const { data, error } = await db.rpc('claim_status_emails', { p_limit: BATCH })
  if (error) return json(500, { error: 'claim failed' })

  let sent = 0, failed = 0
  for (const row of (data ?? []) as Claimed[]) {
    // An event this version of the function has no template for must not stop the batch.
    if (!isStatusEvent(row.event)) {
      await db.rpc('finish_status_email', { p_outbox_id: row.outbox_id, p_error: `no template for event ${String(row.event).slice(0, 40)}` })
      failed++
      continue
    }
    const email = renderStatusEmail({
      event: row.event, requestId: row.request_id, serviceAr: row.service_ar, serviceEn: row.service_en,
      portalUrl, centerEmail,
      logos: { center: `${logoBase}/brand/email/crdc-seal-112.png`, academy: `${logoBase}/brand/email/sams-logo-112.png` },
    })
    let problem: string | null = null
    try {
      const res = await fetch(RESEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: [testRecipient ?? row.recipient],
          subject: testRecipient ? `[TEST] ${email.subject}` : email.subject,
          html: email.html,
          text: email.text,
        }),
      })
      // Keep only the status code: provider error bodies can echo the recipient address.
      if (!res.ok) problem = `provider responded ${res.status}`
    } catch {
      problem = 'provider unreachable'
    }
    const { error: finishError } = await db.rpc('finish_status_email', { p_outbox_id: row.outbox_id, p_error: problem })
    if (problem || finishError) failed++
    else sent++
  }
  return json(200, { claimed: (data ?? []).length, sent, failed })
})
