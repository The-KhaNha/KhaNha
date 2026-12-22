import { privacy } from './privacy';
import { terms } from './terms';
import type { LegalDocument } from './types';

export const LEGAL_DOCUMENTS = { terms, privacy } satisfies Record<string, LegalDocument>;
export type LegalName = keyof typeof LEGAL_DOCUMENTS;

/** "21 December 2026": the day a version took effect, read as an IST date whatever the device's zone. */
export function formatEffectiveDate(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00+05:30`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}
