import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@3.23.8'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const BUCKET = 'identity-documents'

const BodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('view'), document_id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('approve'), document_id: z.string().uuid() }).strict(),
  z.object({
    action: z.literal('reject'),
    document_id: z.string().uuid(),
    reason: z.string().trim().min(5).max(500),
  }).strict(),
])

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json(401, { error: 'unauthorized' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user }, error: userErr } = await userClient.auth.getUser()
  if (userErr || !user) return json(401, { error: 'invalid_session' })

  const adminDb = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: 'crdc' },
  })

  const { data: staff } = await adminDb
    .from('staff_users')
    .select('staff_id, role, is_active')
    .eq('auth_user_id', user.id)
    .maybeSingle()

  if (!staff || !staff.is_active || staff.role !== 'admin') {
    return json(403, { error: 'admin_role_required' })
  }

  const { data: allowed, error: rateError } = await adminDb.rpc('check_rate_limit', {
    p_bucket_key: `review_identity:${staff.staff_id}`,
    p_max_hits: 60,
    p_window_seconds: 3600,
  })
  // Fail closed: if the limit cannot be checked, the request is refused, not let through.
  if (rateError) return json(503, { error: 'rate_limit_unavailable' })
  if (allowed !== true) return json(429, { error: 'review_rate_limited' })

  let body: unknown
  try { body = await req.json() } catch { return json(400, { error: 'invalid_json' }) }

  const parsed = BodySchema.safeParse(body)
  if (!parsed.success) return json(400, { error: 'invalid_request' })
  const input = parsed.data

  const { data: doc, error: docErr } = await adminDb
    .from('identity_documents')
    .select('document_id, researcher_id, status, front_path, back_path, purged_at')
    .eq('document_id', input.document_id)
    .maybeSingle()

  if (docErr || !doc) return json(404, { error: 'document_not_found' })
  if (doc.status !== 'pending' || doc.purged_at) return json(409, { error: 'document_not_pending' })

  const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null
  const userAgent = req.headers.get('user-agent')?.slice(0, 300) ?? null

  // The action is logged first; if logging fails nothing else happens.
  const { error: logErr } = await adminDb.from('identity_document_access_log').insert({
    document_id: doc.document_id,
    researcher_id: doc.researcher_id,
    staff_id: staff.staff_id,
    acted_by: user.id,
    action: input.action,
    ip_address: ipAddress,
    user_agent: userAgent,
  })
  if (logErr) return json(500, { error: 'audit_log_failed' })

  const storage = adminDb.storage.from(BUCKET)

  if (input.action === 'view') {
    const { data: urls, error: urlErr } = await storage.createSignedUrls([doc.front_path, doc.back_path], 60)
    if (urlErr || !urls || urls.length !== 2 || urls.some((u) => !u.signedUrl)) {
      return json(404, { error: 'images_not_found' })
    }
    return json(200, {
      document_id: doc.document_id,
      front_url: urls[0].signedUrl,
      back_url: urls[1].signedUrl,
      expires_in_seconds: 60,
    })
  }

  const nowIso = new Date().toISOString()

  // Conditional update: only one reviewer can move a document out of 'pending'.
  const update = input.action === 'approve'
    ? { status: 'approved', reviewed_at: nowIso, reviewed_by: user.id }
    : { status: 'rejected', reviewed_at: nowIso, reviewed_by: user.id, reject_reason: input.reason }

  const { data: moved, error: moveErr } = await adminDb
    .from('identity_documents')
    .update(update)
    .eq('document_id', doc.document_id)
    .eq('status', 'pending')
    .select('document_id')
  if (moveErr) return json(500, { error: 'update_failed' })
  if (!moved || moved.length === 0) return json(409, { error: 'document_not_pending' })

  if (input.action === 'approve') {
    const { error: verifyErr } = await adminDb
      .from('researchers')
      .update({ identity_verified_at: nowIso })
      .eq('researcher_id', doc.researcher_id)
    if (verifyErr) {
      await adminDb
        .from('identity_documents')
        .update({ status: 'pending', reviewed_at: null, reviewed_by: null })
        .eq('document_id', doc.document_id)
      return json(500, { error: 'verify_failed' })
    }
  }

  // Delete the images after the decision (approve or reject).
  const { error: removeErr } = await storage.remove([doc.front_path, doc.back_path])
  let purged = false
  if (!removeErr) {
    const { error: purgeErr } = await adminDb
      .from('identity_documents')
      .update({ purged_at: new Date().toISOString() })
      .eq('document_id', doc.document_id)
    purged = !purgeErr
  }

  return json(200, { document_id: doc.document_id, status: update.status, purged })
})
