import { tr } from '../../lib/i18n';
import type { PillTone } from '../../components/Pill';
import type { ManagedReview } from '../../types/api';
import { optionalText } from '../auth/validation';
import { VALIDATION } from '../config/fallbacks';

/** The server's bound on a report's or a decision's reason (parity-tested). */
export const REASON_MAX = VALIDATION.review.reasonMax;

/** As the server judges it: trimmed, something visible in it, at most REASON_MAX UTF-16 units. */
export function validateReason(reason: string): string | null {
  const text = optionalText(reason);
  if (!text) return tr('Give a reason.');
  if (text.length > REASON_MAX) return tr('Keep the reason under 200 characters.');
  return null;
}

export const STATUS_PILLS: Record<ManagedReview['status'], { label: string; tone: PillTone }> = {
  PUBLISHED: { label: tr('Published'), tone: 'success' },
  FLAGGED: { label: tr('Waiting for an admin'), tone: 'warning' },
  HIDDEN: { label: tr('Hidden'), tone: 'neutral' },
};

export const RATINGS = [5, 4, 3, 2, 1] as const;
