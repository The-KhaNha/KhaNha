import { tr } from '../../lib/i18n';
import type { Order, OrderReview, ReviewInput } from '../../types/api';

/**
 * The server's tags (`validation.review.tags`); one it adds later shows as its own words. Marked for the Hindi
 * catalog: the staff pages' review lists pass them through `t()`.
 */
const TAG_LABELS: Record<string, string> = {
  great_taste: tr('Great taste'),
  good_value: tr('Good value'),
  quick: tr('Quick'),
  friendly: tr('Friendly'),
  late: tr('Late'),
  cold: tr('Cold'),
  wrong_item: tr('Wrong item'),
  small_portion: tr('Small portion'),
};

export const tagLabel = (tag: string): string => TAG_LABELS[tag] ?? tag.replaceAll('_', ' ');

export interface ReviewDraft {
  /** 0: no star chosen yet. */
  rating: number;
  comment: string;
  tags: string[];
  /** Thumbs by order line id; a line with none is not rated. */
  liked: Record<string, boolean>;
}

/** What the sheet opens with: the earlier review whole (a change replaces it whole), or nothing chosen. */
export function draftFrom(review: OrderReview | null): ReviewDraft {
  const earlier = review && review.id !== null ? review : null;
  return {
    rating: earlier?.rating ?? 0,
    comment: earlier?.comment ?? '',
    tags: earlier?.tags ?? [],
    liked: Object.fromEntries((earlier?.items ?? []).map((i) => [i.orderItemId, i.liked])),
  };
}

export function reviewInput(draft: ReviewDraft, lines: Order['items']): ReviewInput {
  const comment = draft.comment.trim();
  return {
    rating: draft.rating,
    ...(comment && { comment }),
    tags: draft.tags,
    items: lines.flatMap((line) => {
      const liked = draft.liked[line.id];
      return liked === undefined ? [] : [{ orderItemId: line.id, liked }];
    }),
  };
}

export type ReviewCardState =
  { kind: 'rate' } | { kind: 'rated'; rating: number; editableUntil: string | null };

/** What a collected order's page offers; null: nothing (not collected, window over, ratings off). */
export function reviewCardState(
  status: Order['status'],
  review: OrderReview | null | undefined,
  now: Date,
): ReviewCardState | null {
  if (status !== 'COLLECTED' || !review) return null;
  if (review.id === null) return Date.parse(review.until) > now.getTime() ? { kind: 'rate' } : null;
  // A change replaces the review whole, so it is offered only from an answer that carries all of it: an older API
  // (a rollback) leaves out the comment, tags and dish ratings, and editing from it would wipe them.
  const whole =
    review.comment !== undefined && review.tags !== undefined && review.items !== undefined;
  const open = whole && Date.parse(review.editableUntil) > now.getTime();
  return {
    kind: 'rated',
    rating: review.rating,
    editableUntil: open ? review.editableUntil : null,
  };
}

/** The two refusals that end the sheet: sending again cannot succeed. */
const CLOSED_MESSAGES: Record<string, string> = {
  REVIEW_EXISTS: 'You have already rated this order, and the time to change it is over.',
  REVIEW_NOT_ALLOWED: 'This order can no longer be rated.',
};

export function reviewFailure(code: string, message: string): { text: string; closed: boolean } {
  const known = CLOSED_MESSAGES[code];
  return known ? { text: known, closed: true } : { text: message, closed: false };
}
