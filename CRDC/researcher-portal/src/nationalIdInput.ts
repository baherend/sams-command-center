// Form-side helper: turns Arabic-Indic / Persian digits into ASCII digits and strips spaces.
// Kept in sync with normalizeDigits() in supabase/functions/_shared/national-id.ts
// (scripts/national-id-test.ts asserts they behave identically).
export function normalizeNationalIdInput(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[\s\u200b-\u200f\u202a-\u202e]/g, '')
}