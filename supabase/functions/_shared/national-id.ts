// Egyptian national ID (14 digits) structural validation.
// Pure module: no imports, no Node/Deno APIs, so it runs in Edge Functions and in Node tests.
//
// Layout: C YYMMDD GG SSSS K
//   C    = century digit (2 -> 1900s, 3 -> 2000s)
//   GG   = governorate code
//   SSSS = serial; its last digit (13th overall) is odd for male, even for female
//   K    = check digit (no officially published algorithm, so it is not verified here)

export type NationalIdFailure =
  | 'length'
  | 'format'
  | 'century'
  | 'date'
  | 'future'

export type NationalIdResult =
  | {
      ok: true
      nationalId: string
      birthDate: string
      governorateCode: string
      gender: 'male' | 'female'
      unknownGovernorate?: true
    }
  | { ok: false; reason: NationalIdFailure }

export interface ValidateOptions {
  today?: Date
}

// Governorate codes as used in the national ID (88 = born outside Egypt).
// Informational only: an unknown code does not reject the ID, it sets unknownGovernorate so callers can log it.
const GOVERNORATE_CODES: ReadonlySet<string> = new Set([
  '01', '02', '03', '04',
  '11', '12', '13', '14', '15', '16', '17', '18', '19',
  '21', '22', '23', '24', '25', '26', '27', '28', '29',
  '31', '32', '33', '34', '35',
  '88',
])

export function normalizeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[\s\u200b-\u200f\u202a-\u202e]/g, '')
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function validateNationalId(
  input: string,
  options: ValidateOptions = {},
): NationalIdResult {
  const id = normalizeDigits(input)

  if (id.length !== 14) return { ok: false, reason: 'length' }
  if (!/^[0-9]{14}$/.test(id)) return { ok: false, reason: 'format' }

  const centuryDigit = id[0]
  if (centuryDigit !== '2' && centuryDigit !== '3') {
    return { ok: false, reason: 'century' }
  }

  const yy = id.slice(1, 3)
  const mm = id.slice(3, 5)
  const dd = id.slice(5, 7)
  const year = (centuryDigit === '2' ? 1900 : 2000) + Number(yy)
  const month = Number(mm)
  const day = Number(dd)

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return { ok: false, reason: 'date' }
  }

  const birthDate = `${year}-${mm}-${dd}`

  // One day of tolerance so a birth "today" in Cairo is not rejected on a UTC server.
  const today = options.today ?? new Date()
  const limit = new Date(today.getTime() + 24 * 60 * 60 * 1000)
  if (birthDate > isoDate(limit)) return { ok: false, reason: 'future' }

  const governorateCode = id.slice(7, 9)

  const gender = Number(id[12]) % 2 === 1 ? 'male' : 'female'

  return { ok: true, nationalId: id, birthDate, governorateCode, gender, ...(GOVERNORATE_CODES.has(governorateCode) ? {} : { unknownGovernorate: true as const }) }
}