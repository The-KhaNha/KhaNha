import { z } from 'zod';
import { optionalField, typedText } from './common';
import { LIMITS } from './limits';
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
