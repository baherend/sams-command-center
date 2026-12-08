import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@3.23.8'
import { decryptIdentity, loadKeyringFromEnv } from '../_shared/crypto.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const RevealSchema = z.object({
  researcher_id: z.string().uuid(),
  field_name: z.enum(['national_id', 'passport_no']),
  reason: z.string().trim().min(5).max(500),
}).strict()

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
    p_bucket_key: `reveal_identity:${staff.staff_id}`,
    p_max_hits: 20,
    p_window_seconds: 3600,
  })
  // Fail closed: if the limit cannot be checked, the request is refused, not let through.
  if (rateError) return json(503, { error: 'rate_limit_unavailable' })
  if (allowed !== true) return json(429, { error: 'reveal_rate_limited' })

  let body: unknown
  try { body = await req.json() } catch { return json(400, { error: 'invalid_json' }) }

  const parsed = RevealSchema.safeParse(body)
  if (!parsed.success) return json(400, { error: 'invalid_request_or_reason_too_short' })

  const { researcher_id, field_name, reason } = parsed.data
  let keyring
  try { keyring = loadKeyringFromEnv((k) => Deno.env.get(k)) } catch { return json(503, { error: 'encryption_not_configured' }) }

  const { data: researcher, error: fetchErr } = await adminDb
    .from('researchers')
    .select('researcher_id, national_id, national_id_enc, passport_no, passport_no_enc')
    .eq('researcher_id', researcher_id)
    .maybeSingle()

  if (fetchErr || !researcher) return json(404, { error: 'researcher_not_found' })

  const ipAddress = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null
  const userAgent = req.headers.get('user-agent')?.slice(0, 300) ?? null

  const { error: auditErr } = await adminDb
    .from('identity_reveal_log')
    .insert({ researcher_id, revealed_by: user.id, staff_id: staff.staff_id, field_name, reason, ip_address: ipAddress, user_agent: userAgent })

  if (auditErr) return json(500, { error: 'audit_log_failed' })

  const encValue = field_name === 'national_id' ? researcher.national_id_enc : researcher.passport_no_enc
  const legacyPlain = field_name === 'national_id' ? researcher.national_id : researcher.passport_no

  if (encValue) {
    const aad = `crdc.researchers:${researcher_id}:${field_name}`
    const plaintext = await decryptIdentity(encValue, aad, keyring)
    return json(200, { researcher_id, field_name, value: plaintext, encrypted: true })
  }

  if (legacyPlain) return json(200, { researcher_id, field_name, value: legacyPlain, encrypted: false })
  return json(404, { error: 'identity_field_empty' })
})