import { LIMITS } from '../schemas/limits';
import type { SubmitReviewInput } from '../schemas/review.schema';
import type { AuthUser, RequestContext } from '../types/auth';
import {
  notFound,
  reviewExists,
  reviewNotAllowed,
  unauthorized,
  validationError,
} from '../utils/errors';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { isEnabled } from './flags.service';
import { getOrder } from './order.service';
import { getSettings } from './settings.service';
import { DAY_MS } from './team.service';

const REVIEW_COLUMNS =
  'id, order_id, rating, comment, tags, status, created_at, updated_at, items:item_ratings (order_item_id, rating), order:orders!inner (pickup_verified_at)' as const;

export type ReviewRow = Awaited<ReturnType<typeof readReview>>;
export type ReviewOutcome = 'submitted' | 'edited' | 'unchanged';

async function readReview(id: string) {
  const { data } = await supabaseAdmin
    .from('store_reviews')
    .select(REVIEW_COLUMNS)
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}

/** The edit hours or the collection window, whichever closes first: submit_review refuses a change after either. */
async function editableUntil({ created_at, order }: ReviewRow): Promise<Date> {
  const { review_window_days } = await getSettings();
  const editEnds = Date.parse(created_at) + (LIMITS.review.editHours / 24) * DAY_MS;
  // submit_review writes only for a collected order, so the hand-over time is there; the column is nullable.
  const windowEnds = order.pickup_verified_at
    ? Date.parse(order.pickup_verified_at) + review_window_days * DAY_MS
    : editEnds;
  return new Date(Math.min(editEnds, windowEnds));
}

/**
 * POST /api/orders/:id/review: the caller's review of their collected order, or a change to it within the edit window.
 * submit_review decides who may (theirs, collected, inside review_window_days) and keeps the ratings' totals.
 */
export async function submitReview(
  user: AuthUser,
  orderId: string,
  input: SubmitReviewInput,
  ctx: RequestContext,
): Promise<{ review: ReviewRow; outcome: ReviewOutcome; editableUntil: Date }> {
  const order = await getOrder(user, orderId);
  if (order.user_id !== user.id) throw notFound('Order not found.');
  if (!(await isEnabled('reviews', { storeId: order.store_id, userId: user.id, role: user.role })))
    throw reviewNotAllowed();
  try {
    const { data } = await supabaseAdmin
      .rpc('submit_review', {
        p_order_id: orderId,
        p_user_id: user.id,
        p_rating: input.rating,
        p_comment: input.comment,
        p_tags: input.tags,
        p_items: input.items.map((i) => ({
          order_item_id: i.orderItemId,
          rating: i.liked ? 5 : 1,
        })),
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .single()
      .throwOnError();
    const review = await readReview(data.review_id);
    return {
      review,
      outcome: data.outcome as ReviewOutcome,
      editableUntil: await editableUntil(review),
    };
  } catch (err) {
    // The account was deleted while this request was on its way.
    if (raisedByDatabase(err, 'UNAUTHORIZED')) throw unauthorized();
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Order not found.');
    if (raisedByDatabase(err, 'REVIEW_NOT_ALLOWED')) throw reviewNotAllowed();
    if (raisedByDatabase(err, 'REVIEW_EXISTS')) throw reviewExists();
    if (raisedByDatabase(err, 'REVIEW_ITEM_INVALID'))
      throw validationError('Each rated dish must be a line of this order.', 'items');
    throw err;
  }
}
