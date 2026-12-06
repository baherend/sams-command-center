// Symmetric encryption (AES-256-GCM) and blind-index hashing (HMAC-SHA256)
// for sensitive researcher identity fields (national ID and passport number).
//
// Ciphertext format (Crypto-Agility): v1:<kid>:<iv_b64url>:<tag_b64url>:<cipher_b64url>
// Uses standard Web Crypto API so it runs identically in Supabase Edge Functions (Deno) and Node tests.

const VERSION = 'v1'
const IV_BYTES = 12
const TAG_BITS = 128

export interface KeyringConfig {
  activeKid: string
  encryptionKeys: Record<string, string>
  hmacKey: string
}

function decodeKeyBytes(raw: string, label: string): Uint8Array {
  const trimmed = raw.trim()
  let bytes: Uint8Array
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    bytes = new Uint8Array(32)
    for (let i = 0; i < 32; i++) {
      bytes[i] = parseInt(trimmed.slice(i * 2, i * 2 + 2), 16)
    }
  } else {
    const b64 = trimmed.replace(/-/g, '+').replace(/_/g, '/')
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
    const bin = atob(b64 + pad)
    bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  }
  if (bytes.length !== 32) {
    throw new Error(`${label} must decode to exactly 32 bytes (got ${bytes.length})`)
  }
  return bytes
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/')
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
  const bin = atob(b64 + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function loadKeyringFromEnv(envGet: (name: string) => string | undefined): KeyringConfig {
  const activeKid = (envGet('IDENTITY_ACTIVE_KID') ?? '').trim()
  const keysJson = (envGet('IDENTITY_ENC_KEYS_JSON') ?? '').trim()
  const hmacKey = (envGet('IDENTITY_HMAC_KEY') ?? '').trim()

  if (!activeKid || !keysJson || !hmacKey) {
    throw new Error('Missing IDENTITY_ACTIVE_KID, IDENTITY_ENC_KEYS_JSON, or IDENTITY_HMAC_KEY')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(keysJson)
  } catch {
    throw new Error('IDENTITY_ENC_KEYS_JSON must be valid JSON object mapping kid -> key')
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('IDENTITY_ENC_KEYS_JSON must be an object')
  }

  const encryptionKeys = parsed as Record<string, string>
  if (!encryptionKeys[activeKid]) {
    throw new Error(`Active key ID "${activeKid}" not found in IDENTITY_ENC_KEYS_JSON`)
  }

  return { activeKid, encryptionKeys, hmacKey }
}

export async function encryptIdentity(
  plaintext: string,
  aadContext: string,
  config: KeyringConfig,
): Promise<string> {
  const rawKey = config.encryptionKeys[config.activeKid]
  if (!rawKey) throw new Error(`Unknown encryption key ID: ${config.activeKid}`)

  const keyBytes = decodeKeyBytes(rawKey, `Encryption key ${config.activeKid}`)
  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt'])

  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const enc = new TextEncoder()
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(aadContext), tagLength: TAG_BITS },
      cryptoKey,
      enc.encode(plaintext),
    ),
  )

  const tagStart = sealed.length - TAG_BITS / 8
  const ciphertext = sealed.slice(0, tagStart)
  const tag = sealed.slice(tagStart)

  return `${VERSION}:${config.activeKid}:${toBase64Url(iv)}:${toBase64Url(tag)}:${toBase64Url(ciphertext)}`
}

export async function decryptIdentity(
  packed: string,
  aadContext: string,
  config: KeyringConfig,
): Promise<string> {
  const parts = packed.split(':')
  if (parts.length !== 5) throw new Error('Malformed encrypted identity payload')

  const [version, kid, ivB64, tagB64, cipherB64] = parts
  if (version !== VERSION) throw new Error(`Unsupported ciphertext version: ${version}`)

  const rawKey = config.encryptionKeys[kid]
  if (!rawKey) throw new Error(`Decryption key not found for kid: ${kid}`)

  const keyBytes = decodeKeyBytes(rawKey, `Encryption key ${kid}`)
  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt'])

  const iv = fromBase64Url(ivB64)
  const tag = fromBase64Url(tagB64)
  const ciphertext = fromBase64Url(cipherB64)

  const combined = new Uint8Array(ciphertext.length + tag.length)
  combined.set(ciphertext, 0)
  combined.set(tag, ciphertext.length)

  const enc = new TextEncoder()
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aadContext), tagLength: TAG_BITS },
    cryptoKey,
    combined,
  )
  return new TextDecoder().decode(plainBuf)
}

export async function computeBlindIndex(
  normalizedValue: string,
  config: KeyringConfig,
): Promise<string> {
  const hmacBytes = decodeKeyBytes(config.hmacKey, 'IDENTITY_HMAC_KEY')
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    hmacBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(normalizedValue))
  return toHex(new Uint8Array(sig))
}

export function maskIdentity(value: string): string {
  const clean = value.trim()
  if (clean.length <= 4) return '*'.repeat(clean.length)
  return '*'.repeat(clean.length - 4) + clean.slice(-4)
}