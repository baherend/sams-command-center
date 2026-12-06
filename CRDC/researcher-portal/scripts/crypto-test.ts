import assert from 'node:assert/strict'
import {
  computeBlindIndex,
  decryptIdentity,
  encryptIdentity,
  loadKeyringFromEnv,
  maskIdentity,
  type KeyringConfig,
} from '../../../supabase/functions/_shared/crypto.ts'

const testKey1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const testKey2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'
const hmacKey = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789'

const config: KeyringConfig = {
  activeKid: 'k1',
  encryptionKeys: { k1: testKey1, k2: testKey2 },
  hmacKey,
}

async function run() {
  const aad = 'crdc.researchers:11111111-1111-1111-1111-111111111111:national_id'
  const otherAad = 'crdc.researchers:22222222-2222-2222-2222-222222222222:national_id'
  const plain = '29501010201234'

  // 1. Encrypt & decrypt roundtrip
  const sealed = await encryptIdentity(plain, aad, config)
  assert.ok(sealed.startsWith('v1:k1:'), 'Must include version and active key ID')
  const decrypted = await decryptIdentity(sealed, aad, config)
  assert.equal(decrypted, plain)

  // 2. AAD mismatch (swapping ciphertext between rows) must fail
  await assert.rejects(() => decryptIdentity(sealed, otherAad, config))

  // 3. Key rotation support (decrypting k1 after switching activeKid to k2)
  const rotatedConfig: KeyringConfig = { ...config, activeKid: 'k2' }
  assert.equal(await decryptIdentity(sealed, aad, rotatedConfig), plain)

  // 4. Blind index determinism & isolation
  const b1 = await computeBlindIndex(`eg:${plain}`, config)
  const b2 = await computeBlindIndex(`eg:${plain}`, config)
  const b3 = await computeBlindIndex('eg:29501010201235', config)
  assert.equal(b1, b2)
  assert.notEqual(b1, b3)
  assert.equal(b1.length, 64)

  // 5. Masking
  assert.equal(maskIdentity('29501010201234'), '**********1234')
  assert.equal(maskIdentity('A12345'), '**2345')

  // 6. Env loader validation
  const loaded = loadKeyringFromEnv((k) => ({
    IDENTITY_ACTIVE_KID: 'k1',
    IDENTITY_ENC_KEYS_JSON: JSON.stringify({ k1: testKey1 }),
    IDENTITY_HMAC_KEY: hmacKey,
  }[k]))
  assert.equal(loaded.activeKid, 'k1')

  console.log('crypto-test passed!')
}

run()