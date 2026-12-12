import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@3.23.8'
import { normalizeDigits, validateNationalId } from '../_shared/national-id.ts'
import { computeBlindIndex, encryptIdentity, loadKeyringFromEnv, maskIdentity } from '../_shared/crypto.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const PayloadSchema = z.object({
  full_name: z.string().trim().min(3).max(200),
  applicant_type: z.enum(['egyptian', 'foreign']),
  national_id: z.string().optional().nullable(),
  passport_no: z.string().optional().nullable(),
  nationality: z.string().trim().min(2).max(100).optional().nullable(),
  degree_id: z.number().int().positive().optional().nullable(),
  specialty: z.string().trim().max(200).optional().nullable(),
}).strict()

function normalizePassport(raw: string): string {
  return normalizeDigits(raw).toUpperCase().replace(/[^A-Z0-9]/g, '')
}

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
  if (userErr || !user || !user.email) return json(401, { error: 'invalid_session' })

  const adminDb = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: 'crdc' },
  })

  const { data: allowed, error: rateError } = await adminDb.rpc('check_rate_limit', {
    p_bucket_key: `register_researcher:${user.id}`,
    p_max_hits: 5,
    p_window_seconds: 600,
  })
  // Fail closed: if the limit cannot be checked, the request is refused, not let through.
  if (rateError) return json(503, { error: 'rate_limit_unavailable' })
  if (allowed !== true) return json(429, { error: 'rate_limited' })

  let body: unknown
  try { body = await req.json() } catch { return json(400, { error: 'invalid_json' }) }

  const parsed = PayloadSchema.safeParse(body)
  if (!parsed.success) return json(400, { error: 'validation_error' })

  const input = parsed.data
  let keyring
  try { keyring = loadKeyringFromEnv((k) => Deno.env.get(k)) } catch { return json(503, { error: 'encryption_not_configured' }) }

  const researcherId = crypto.randomUUID()
  let nationalIdEnc: string | null = null
  let nationalIdBlind: string | null = null
  let nationalIdMasked: string | null = null
  let passportEnc: string | null = null
  let passportBlind: string | null = null
  let passportMasked: string | null = null
  let cleanNationality: string | null = null

  if (input.applicant_type === 'egyptian') {
    const nidCheck = validateNationalId(input.national_id ?? '')
    if (!nidCheck.ok) return json(422, { error: `invalid_national_id_${nidCheck.reason}` })
    if (nidCheck.unknownGovernorate) console.warn('register-researcher: unknown governorate code', nidCheck.governorateCode)

    const aad = `crdc.researchers:${researcherId}:national_id`
    nationalIdEnc = await encryptIdentity(nidCheck.nationalId, aad, keyring)
    nationalIdBlind = await computeBlindIndex(`eg:${nidCheck.nationalId}`, keyring)
    nationalIdMasked = maskIdentity(nidCheck.nationalId)
  } else {
    const rawPassport = normalizePassport(input.passport_no ?? '')
    cleanNationality = (input.nationality ?? '').trim()
    if (rawPassport.length < 3 || rawPassport.length > 30 || cleanNationality.length < 2) {
      return json(422, { error: 'invalid_passport_or_nationality' })
    }
    const aad = `crdc.researchers:${researcherId}:passport_no`
    passportEnc = await encryptIdentity(rawPassport, aad, keyring)
    passportBlind = await computeBlindIndex(`fp:${cleanNationality.toLowerCase()}:${rawPassport}`, keyring)
    passportMasked = maskIdentity(rawPassport)
  }

  const { data: inserted, error: insertErr } = await adminDb
    .from('researchers')
    .insert({
      researcher_id: researcherId,
      auth_user_id: user.id,
      full_name: input.full_name,
      applicant_type: input.applicant_type,
      nationality: cleanNationality,
      national_id: null,
      passport_no: null,
      national_id_enc: nationalIdEnc,
      national_id_blind_index: nationalIdBlind,
      national_id_masked: nationalIdMasked,
      passport_no_enc: passportEnc,
      passport_no_blind_index: passportBlind,
      passport_no_masked: passportMasked,
      degree_id: input.degree_id ?? null,
      specialty: input.specialty || null,
      email: user.email.trim().toLowerCase(),
    })
    .select('researcher_id, full_name, applicant_type, email, degree_id, specialty, nationality, national_id_masked, passport_no_masked, created_at')
    .single()

  if (insertErr) {
    if (insertErr.code === '23505') return json(409, { error: 'duplicate_identity', details: insertErr.message })
    return json(400, { error: 'insert_failed', code: insertErr.code })
  }

  return json(201, { profile: inserted })
})