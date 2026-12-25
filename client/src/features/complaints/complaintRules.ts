import { tr } from '../../lib/i18n';
import { trimBlank } from '../auth/validation';
import { VALIDATION } from '../config/fallbacks';
import type { Complaint, HandledComplaint } from '../../types/api';
import type { Decision } from '../../services/complaints';

/**
 * The server's bounds on a complaint's text, an answer's note, and the most rows one list returns (parity-tested with
 * the server).
 */
export const { bodyMax: BODY_MAX, noteMax: NOTE_MAX, listMax: LIST_MAX } = VALIDATION.complaint;
/** How long a store has to answer before an admin takes it over: the law's number, not a setting (CONFIGURATION.md). */
export const STORE_ANSWER_HOURS = 48;
const MS_PER_HOUR = 60 * 60 * 1000;

export const KINDS: readonly { value: Complaint['kind']; label: string }[] = [
  { value: 'WRONG_ITEM', label: tr('Wrong item') },
  { value: 'MISSING_ITEM', label: tr('Missing item') },
  { value: 'QUALITY', label: tr('Food quality') },
  { value: 'LATE', label: tr('Took too long') },
  { value: 'REFUND', label: tr('I want a refund') },
  { value: 'OTHER', label: tr('Something else') },
];
export const kindLabel = (kind: Complaint['kind']): string =>
  KINDS.find((k) => k.value === kind)?.label ?? kind;

export interface StatusLine {
  label: string;
  text: string;
  /** The badge's tone classes (the order status badges' tokens). */
  tone: string;
}

/** What the customer reads about where their complaint is. */
export function statusLine(complaint: Pick<Complaint, 'status' | 'resolution'>): StatusLine {
  if (complaint.status === 'OPEN')
    return {
      label: tr('Received'),
      text: tr('The café has 48 hours to answer.'),
      tone: 'bg-gold-50 text-gold-700',
    };
  if (complaint.status === 'ESCALATED')
    return {
      label: tr('With our team'),
      text: tr('Our grievance officer is looking at it.'),
      tone: 'bg-brand-50 text-brand-700',
    };
  return complaint.resolution === 'PUT_RIGHT'
    ? { label: tr('Put right'), text: tr('Answered.'), tone: 'bg-success-50 text-success-700' }
    : { label: tr('Declined'), text: tr('Answered.'), tone: 'bg-cancel-50 text-cancel-700' };
}

/** Whole hours since `createdAt`. */
export const hoursOld = (createdAt: string, now: number): number =>
  Math.max(0, Math.floor((now - Date.parse(createdAt)) / MS_PER_HOUR));

/** A store's open complaint against its 48 hours; past them the sweep hands it to an admin and it can no longer be answered. */
export function ageAgainstLimit(
  complaint: Pick<HandledComplaint, 'createdAt'>,
  now: number,
): { hours: number; late: boolean; ratio: number } {
  const hours = hoursOld(complaint.createdAt, now);
  return {
    hours,
    late: hours >= STORE_ANSWER_HOURS,
    ratio: Math.min(1, hours / STORE_ANSWER_HOURS),
  };
}

/** The complaint's own text: required, trimmed, within its bound. */
export function validateReport(body: string): string | null {
  if (!body.trim()) return tr('Tell us what happened.');
  if (body.trim().length > BODY_MAX) return tr('Keep it under 1000 characters.');
  return null;
}

/** An answer's note: a decline must say why; any note stays within its bound. */
export function validateNote(decision: Decision, note: string): string | null {
  if (decision === 'DECLINED' && !trimBlank(note)) return tr('Tell the customer why.');
  if (trimBlank(note).length > NOTE_MAX) return tr('Keep the note under 500 characters.');
  return null;
}

export const DECISIONS: readonly { value: Decision; label: string }[] = [
  { value: 'PUT_RIGHT', label: tr('Put it right') },
  { value: 'DECLINED', label: tr('Decline') },
  { value: 'REFUND_ASKED', label: tr('Ask an admin for a refund') },
];

export const ESCALATION_REASONS: Record<
  NonNullable<HandledComplaint['escalationReason']>,
  string
> = {
  GRIEVANCE_OFFICER: tr('Written to the grievance officer'),
  REVIEW_LIMIT: tr('Past the review limit'),
  REFUND_ASKED: tr('The café asked for a refund'),
  STORE_TIMEOUT: tr('The café did not answer in 48 hours'),
};
