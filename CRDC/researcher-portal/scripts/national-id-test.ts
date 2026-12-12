import assert from 'node:assert/strict'
import { normalizeNationalIdInput } from '../src/nationalIdInput.ts'
import { identityConstraintMessage } from '../src/identityErrors.ts'
import {
  normalizeDigits,
  validateNationalId,
} from '../../../supabase/functions/_shared/national-id.ts'

// Synthetic IDs only: century + yymmdd + governorate + 4-digit serial (last = gender) + check digit
const make = (c: string, ymd: string, gov: string, serial: string, chk = '4') =>
  `${c}${ymd}${gov}${serial}${chk}`

const ARABIC_INDIC = 0x0660
const PERSIAN = 0x06f0
const toDigits = (s: string, base: number) =>
  s.replace(/\d/g, (d) => String.fromCharCode(base + Number(d)))

const TODAY = new Date('2026-12-06T00:00:00Z')
const failures: string[] = []

function test(name: string, fn: () => void) {
  try {
    fn()
    console.log(`ok   - ${name}`)
  } catch (e) {
    failures.push(name)
    console.log(`FAIL - ${name}\n       ${(e as Error).message}`)
  }
}

test('normalizeDigits converts Arabic-Indic and Persian digits and strips spaces', () => {
  assert.equal(normalizeDigits(toDigits('30001010100114', ARABIC_INDIC)), '30001010100114')
  assert.equal(normalizeDigits(toDigits('30001010100114', PERSIAN)), '30001010100114')
  assert.equal(normalizeDigits(' 3000 1010 1001 14 '), '30001010100114')
})

test('valid male born 2000 in Cairo', () => {
  const r = validateNationalId(make('3', '000101', '01', '0011'), { today: TODAY })
  assert.deepEqual(r, {
    ok: true,
    nationalId: '30001010100114',
    birthDate: '2000-01-01',
    governorateCode: '01',
    gender: 'male',
  })
})

test('valid female born 1990 in Alexandria', () => {
  const r = validateNationalId(make('2', '900101', '02', '0012'), { today: TODAY })
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.birthDate, '1990-01-01')
    assert.equal(r.gender, 'female')
    assert.equal(r.governorateCode, '02')
  }
})

test('accepts Arabic-Indic digits after normalization', () => {
  const r = validateNationalId(toDigits('30001010100114', ARABIC_INDIC), { today: TODAY })
  assert.ok(r.ok)
})

test('governorate 88 (born abroad) is accepted', () => {
  assert.ok(validateNationalId(make('2', '900101', '88', '0011'), { today: TODAY }).ok)
})

test('Feb 29: 2000 is leap (accepted), 1900 is not (rejected)', () => {
  assert.ok(validateNationalId(make('3', '000229', '01', '0011'), { today: TODAY }).ok)
  const bad = validateNationalId(make('2', '000229', '01', '0011'), { today: TODAY })
  assert.deepEqual(bad, { ok: false, reason: 'date' })
})

test('rejects wrong length', () => {
  assert.deepEqual(validateNationalId('3000101010011', { today: TODAY }), { ok: false, reason: 'length' })
  assert.deepEqual(validateNationalId('300010101001144', { today: TODAY }), { ok: false, reason: 'length' })
})

test('rejects letters and symbols', () => {
  assert.deepEqual(validateNationalId('3000101010011a', { today: TODAY }), { ok: false, reason: 'format' })
})

test('rejects century digit other than 2 or 3', () => {
  assert.deepEqual(validateNationalId(make('4', '000101', '01', '0011'), { today: TODAY }), { ok: false, reason: 'century' })
})

test('rejects invalid month or day', () => {
  assert.deepEqual(validateNationalId(make('2', '901301', '01', '0011'), { today: TODAY }), { ok: false, reason: 'date' })
  assert.deepEqual(validateNationalId(make('2', '900230', '01', '0011'), { today: TODAY }), { ok: false, reason: 'date' })
})

test('rejects birth date in the future', () => {
  assert.deepEqual(validateNationalId(make('3', '301231', '01', '0011'), { today: TODAY }), { ok: false, reason: 'future' })
})

test('accepts unknown governorate code but flags it', () => {
  assert.deepEqual(validateNationalId(make('2', '900101', '99', '0011'), { today: TODAY }), { ok: true, nationalId: make('2', '900101', '99', '0011'), birthDate: '1990-01-01', governorateCode: '99', gender: 'male', unknownGovernorate: true })
})

test('form helper normalizes digits exactly like the shared validator', () => {
  const samples = ['30001010100114', ' 3000 1010 1001 14 ', '', 'abc']
  for (const s of samples) {
    for (const v of [s, toDigits(s, ARABIC_INDIC), toDigits(s, PERSIAN)]) {
      assert.equal(normalizeNationalIdInput(v), normalizeDigits(v))
    }
  }
  assert.equal(
    normalizeNationalIdInput(toDigits('30001010100114', ARABIC_INDIC)),
    '30001010100114',
  )
})

test('identity constraints map to distinct, specific messages', () => {
  const dup = identityConstraintMessage('researchers_national_id_key')
  const fmt = identityConstraintMessage('researchers_national_id_format')
  const pass = identityConstraintMessage('researchers_passport_nationality_key')
  assert.ok(dup && fmt && pass)
  if (dup && fmt && pass) {
    assert.match(dup.en, /already registered/i)
    assert.match(fmt.en, /14 digits/i)
    assert.match(pass.en, /passport/i)
    assert.equal(new Set([dup.ar, fmt.ar, pass.ar]).size, 3)
    for (const m of [dup, fmt, pass]) {
      assert.ok(m.ar.length > 10 && m.en.length > 10)
    }
  }
})

test('unknown constraint returns undefined', () => {
  assert.equal(identityConstraintMessage('some_other_constraint'), undefined)
})

if (failures.length) {
  console.log(`\n${failures.length} test(s) failed`)
  process.exit(1)
}
console.log('\nall national-id tests passed')