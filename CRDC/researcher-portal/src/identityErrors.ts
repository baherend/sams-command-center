// Specific, user-facing messages for the identity-related database constraints.
// Dependency-free on purpose so it can be unit-tested from plain Node scripts.

export type IdentityMessage = { ar: string; en: string }

const MESSAGES: Record<string, IdentityMessage> = {
  researchers_national_id_key: {
    ar: 'هذا الرقم القومي مسجّل بالفعل. إذا كان رقمك فتواصل مع إدارة المركز.',
    en: 'This national ID is already registered. If it is yours, please contact center administration.',
  },
  researchers_national_id_format: {
    ar: 'الرقم القومي يجب أن يكون ١٤ رقمًا وبه تاريخ ميلاد صالح. راجع الرقم وحاول مرة أخرى.',
    en: 'The national ID must be 14 digits and contain a valid birth date. Please check it and try again.',
  },
  researchers_passport_nationality_key: {
    ar: 'رقم جواز السفر هذا مسجّل بالفعل لنفس الجنسية. إذا كان جوازك فتواصل مع إدارة المركز.',
    en: 'This passport number is already registered for this nationality. If it is yours, please contact center administration.',
  },
}

export const IDENTITY_CONSTRAINT_NAMES: readonly string[] = Object.keys(MESSAGES)

export function identityConstraintMessage(constraint: string): IdentityMessage | undefined {
  return MESSAGES[constraint]
}