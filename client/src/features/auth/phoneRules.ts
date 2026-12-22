/**
 * Phone numbers with their country code (P15, the user, 22 December 2026): the country picker and the number are
 * joined into `+<code><digits>`, the form the server stores. A bare 10-digit number is an Indian one, as the server
 * reads it too (server/src/schemas/common.ts).
 */

export interface CountryCode {
  /** `+` and the calling code. */
  code: string;
  name: string;
}

/** India first, then the countries campus visitors most often come from (presentation constant; add as needed). */
export const COUNTRY_CODES: CountryCode[] = [
  { code: '+91', name: 'India' },
  { code: '+977', name: 'Nepal' },
  { code: '+880', name: 'Bangladesh' },
  { code: '+94', name: 'Sri Lanka' },
  { code: '+971', name: 'United Arab Emirates' },
  { code: '+966', name: 'Saudi Arabia' },
  { code: '+974', name: 'Qatar' },
  { code: '+65', name: 'Singapore' },
  { code: '+60', name: 'Malaysia' },
  { code: '+44', name: 'United Kingdom' },
  { code: '+1', name: 'United States / Canada' },
  { code: '+61', name: 'Australia' },
  { code: '+49', name: 'Germany' },
];

export const DEFAULT_COUNTRY_CODE = '+91';

const digitsOf = (value: string) => value.replace(/\D/g, '');

/**
 * `+<code><digits>`, or '' while no digit has been typed. A number typed with its own `+` (a country not listed) is
 * kept as typed, without the picker's code.
 */
export function joinPhone(code: string, national: string): string {
  const digits = digitsOf(national);
  if (!digits) return '';
  return national.trim().startsWith('+') ? `+${digits}` : `${code}${digits}`;
}

/** A number as the picker shows it, joined again: a bare 10-digit one gets +91, a whole one keeps its own code. */
export function normalizePhone(value: string): string {
  const { code, national } = splitPhone(value);
  return joinPhone(code, national);
}

/**
 * A stored number split for the picker: the longest listed code it starts with (so +977 is never read as +97...), or
 * India's for a bare number. A `+` number from a country not listed keeps its whole value in the number box.
 */
export function splitPhone(value: string | null | undefined): { code: string; national: string } {
  const compact = (value ?? '').replace(/[\s\-()]/g, '');
  if (!compact.startsWith('+')) {
    // A whole number saved without its + (an older draft: 919876543210, or 85512345678 from a country not listed) is
    // international, as the server reads it, never an Indian number of 11 digits or more.
    // 0 then ten digits is an Indian number dialled with its trunk 0, as the server reads it.
    if (/^0\d{10}$/.test(compact))
      return { code: DEFAULT_COUNTRY_CODE, national: compact.slice(1) };
    if (/^\d{11,15}$/.test(compact)) return splitPhone(`+${compact}`);
    return { code: DEFAULT_COUNTRY_CODE, national: compact };
  }
  const match = [...COUNTRY_CODES]
    .sort((a, b) => b.code.length - a.code.length)
    .find((c) => compact.startsWith(c.code));
  return match
    ? { code: match.code, national: compact.slice(match.code.length) }
    : { code: DEFAULT_COUNTRY_CODE, national: compact };
}
