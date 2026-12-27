import { z } from 'zod';
import { optionalField, typedText, visibleLength } from './common';
import { LIMITS } from './limits';
import { listNotificationsSchema } from './notification.schema';
import { MAX_ITEM_LINES_HARD } from './order.schema';

const { commentMax, tags } = LIMITS.review;

/** POST /api/orders/:id/review: stars for the café, a thumb for each dish (an order line), tags and a comment. */
export const submitReviewSchema = z.strictObject({
  rating: z
    .number('rating must be a number from 1 to 5.')
    .int('rating must be a whole number from 1 to 5.')
    .min(1, 'rating must be from 1 to 5.')
    .max(5, 'rating must be from 1 to 5.'),
  comment: optionalField(typedText(commentMax, `Please keep it under ${commentMax} characters.`)),
  tags: z
    .array(z.enum(tags, `Each tag must be one of: ${tags.join(', ')}.`))
    .max(tags.length)
    .refine((list) => new Set(list).size === list.length, 'Each tag may appear once.')
    .default([]),
  items: z
    .array(
      z.strictObject({
        orderItemId: z.uuid('orderItemId must be a UUID.'),
        liked: z.boolean('liked must be true or false.'),
      }),
    )
    .max(MAX_ITEM_LINES_HARD, `An order has at most ${MAX_ITEM_LINES_HARD} lines.`)
    .refine(
      // A UUID is the same id in either case.
      (list) => new Set(list.map((i) => i.orderItemId.toLowerCase())).size === list.length,
      'Each dish may be rated once.',
    )
    .default([]),
});
export type SubmitReviewInput = z.infer<typeof submitReviewSchema>;

export const REVIEW_STATUSES = ['PUBLISHED', 'FLAGGED', 'HIDDEN'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** The keyset cursor of every review list: the previous page's nextCursor, `<created_at>|<id>`, as the inbox's. */
const cursor = listNotificationsSchema.shape.cursor;

/** GET /api/stores/:storeRef/reviews. */
export const listPublicReviewsSchema = z.object({ cursor });
export type ListPublicReviewsQuery = z.infer<typeof listPublicReviewsSchema>;

/** GET /api/stores/:storeId/reviews/manage (every status when none is sent) and GET /api/admin/reviews (FLAGGED). */
export const listManagedReviewsSchema = z.object({
  status: z
    .enum(REVIEW_STATUSES, `status must be one of: ${REVIEW_STATUSES.join(', ')}.`)
    .optional(),
  // One star count only (the Reviews tab's filter); every rating when none is sent.
  rating: z.coerce
    .number('rating must be a number.')
    .int('rating must be a whole number.')
    .min(1, 'rating must be 1 to 5.')
    .max(5, 'rating must be 1 to 5.')
    .optional(),
  cursor,
});
export type ListManagedReviewsQuery = z.infer<typeof listManagedReviewsSchema>;

const { reasonMax } = LIMITS.review;
const reason = typedText(reasonMax, `Please keep the reason under ${reasonMax} characters.`).refine(
  (value) => visibleLength(value) > 0,
  'Please give a reason.',
);

/** POST /api/stores/:storeId/reviews/:reviewId/report: why the café thinks an admin should look at it. */
export const reportReviewSchema = z.strictObject({ reason });
export type ReportReviewInput = z.infer<typeof reportReviewSchema>;

/** PATCH /api/admin/reviews/:id: publish it (it counts again) or hide it, and why. */
export const moderateReviewSchema = z.strictObject({
  status: z.enum(['PUBLISHED', 'HIDDEN'], 'status must be PUBLISHED or HIDDEN.'),
  reason,
});
export type ModerateReviewInput = z.infer<typeof moderateReviewSchema>;
