import { likedPercent, storeRating, type RatingSettings } from '../domain/ratings';
import { LIMITS } from '../schemas/limits';
import type { ReviewStatus, SubmitReviewInput } from '../schemas/review.schema';
import type {
  ManagedReviewDto,
  ManagedReviewsPageDto,
  OrderReviewDto,
  PublicReviewsPageDto,
  StoreRatingDto,
} from '../types/api';
import type { AuthUser, RequestContext } from '../types/auth';
import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import {
  notFound,
  reviewExists,
  reviewNotAllowed,
  unauthorized,
  validationError,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { toManagedReviewDto, toPublicReviewDto } from '../utils/insightSerializers';
import { chunked, raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { isEnabled } from './flags.service';
import { getOrder } from './order.service';
import { getSettings } from './settings.service';
import { invalidateStore } from './store.service';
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
function editableUntilOf(
  createdAt: string,
  pickupVerifiedAt: string | null,
  windowDays: number,
): Date {
  const editEnds = Date.parse(createdAt) + (LIMITS.review.editHours / 24) * DAY_MS;
  // submit_review writes only for a collected order, so the hand-over time is there; the column is nullable.
  const windowEnds = pickupVerifiedAt
    ? Date.parse(pickupVerifiedAt) + windowDays * DAY_MS
    : editEnds;
  return new Date(Math.min(editEnds, windowEnds));
}

async function editableUntil({ created_at, order }: ReviewRow): Promise<Date> {
  const { review_window_days } = await getSettings();
  return editableUntilOf(created_at, order.pickup_verified_at, review_window_days);
}

/**
 * Every cached read a review write changes (P7.5): the café's first page of reviews, and its stars and its dishes'
 * thumbs, which ride on its store row, the store list and its menu (storeRatings, itemsLiked).
 */
export function invalidateRatings(storeId: string): void {
  invalidate(`store_reviews:${storeId}`);
  invalidateStore(storeId);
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
    // Before any read that can fail: the write is committed, and a retry of it reports 'unchanged'.
    if (data.outcome !== 'unchanged') invalidateRatings(order.store_id);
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

/** A page of any list of reviews. */
const REVIEWS_PAGE_SIZE = 20;

// Named: store_reviews has three foreign keys to profiles (the writer, the reporter, the moderator).
const REVIEW_LIST_COLUMNS =
  'id, store_id, order_id, rating, comment, tags, status, created_at, store:stores!inner (name), reported_reason, reported_at, moderated_reason, moderated_at, author:profiles!store_reviews_user_id_fkey!inner (name, deleted_at), items:item_ratings (menu_item_id, rating, line:order_items!inner (name))' as const;

/** One page, newest first; `cursor` is the previous page's `nextCursor`, `<created_at>|<id>`. */
async function reviewPage(
  where: { storeId?: string; status?: ReviewStatus; rating?: number },
  cursor?: string,
) {
  let query = supabaseAdmin
    .from('store_reviews')
    .select(REVIEW_LIST_COLUMNS)
    .order('created_at', { ascending: false })
    // The id breaks ties, so two reviews written at the same instant are both paged, in a fixed order.
    .order('id', { ascending: false })
    .limit(REVIEWS_PAGE_SIZE + 1);
  if (where.storeId) query = query.eq('store_id', where.storeId);
  if (where.status) query = query.eq('status', where.status);
  if (where.rating) query = query.eq('rating', where.rating);
  if (cursor) {
    const [at, id] = cursor.split('|');
    query = query.or(`created_at.lt."${at}",and(created_at.eq."${at}",id.lt.${id})`);
  }
  const { data } = await query.throwOnError();
  const rows = data.slice(0, REVIEWS_PAGE_SIZE);
  const last = rows.at(-1);
  return {
    rows,
    nextCursor: data.length > REVIEWS_PAGE_SIZE && last ? `${last.created_at}|${last.id}` : null,
  };
}

export type ReviewListRow = Awaited<ReturnType<typeof reviewPage>>['rows'][number];

/**
 * GET /api/stores/:storeRef/reviews: the café's PUBLISHED reviews, newest first. The first page is cached under
 * `store_reviews:<storeId>` (invalidateRatings drops it on every review write); later pages are read fresh.
 */
export async function listPublicReviews(
  storeId: string,
  cursor?: string,
): Promise<PublicReviewsPageDto> {
  const load = async () => {
    const { rows, nextCursor } = await reviewPage({ storeId, status: 'PUBLISHED' }, cursor);
    return { reviews: rows.map(toPublicReviewDto), nextCursor };
  };
  return cursor ? load() : cached(`store_reviews:${storeId}`, PUBLIC_READ_TTL_MS, load);
}

/** GET /api/stores/:storeId/reviews/manage and GET /api/admin/reviews: one café's, or every café's. Never cached. */
export async function listManagedReviews(
  where: { storeId?: string; status?: ReviewStatus; rating?: number },
  cursor?: string,
): Promise<ManagedReviewsPageDto> {
  const { rows, nextCursor } = await reviewPage(where, cursor);
  return { reviews: rows.map(toManagedReviewDto), nextCursor };
}

async function readManagedReview(id: string): Promise<ManagedReviewDto> {
  const { data } = await supabaseAdmin
    .from('store_reviews')
    .select(REVIEW_LIST_COLUMNS)
    .eq('id', id)
    .single()
    .throwOnError();
  return toManagedReviewDto(data);
}

/**
 * POST /api/stores/:storeId/reviews/:reviewId/report: a manager or the owner flags a published review of their café
 * for an admin (report_review). `changed` is false for a repeat, or a review already flagged or hidden: nothing written.
 * Another café's review is 404.
 */
export async function reportReview(
  storeId: string,
  reviewId: string,
  reason: string,
  ctx: RequestContext,
): Promise<{ review: ManagedReviewDto; changed: boolean }> {
  if (!isUuid(reviewId)) throw notFound('Review not found.');
  let changed: boolean;
  try {
    const { data } = await supabaseAdmin
      .rpc('report_review', {
        p_store_id: storeId,
        p_review_id: reviewId,
        p_reason: reason,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    changed = data;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Review not found.');
    throw err;
  }
  if (changed) invalidateRatings(storeId);
  return { review: await readManagedReview(reviewId), changed };
}

/**
 * PATCH /api/admin/reviews/:id: an admin publishes or hides a review, with a reason (moderate_review; the status change
 * is audited). `changed` is false when it already had that status.
 */
export async function moderateReview(
  reviewId: string,
  status: 'PUBLISHED' | 'HIDDEN',
  reason: string,
  ctx: RequestContext,
): Promise<{ review: ManagedReviewDto; changed: boolean }> {
  if (!isUuid(reviewId)) throw notFound('Review not found.');
  // The café whose caches to drop, read before the write: a failed read after it would leave them stale, and a retry
  // reports no change. A review never moves to another café.
  const { data: target } = await supabaseAdmin
    .from('store_reviews')
    .select('store_id')
    .eq('id', reviewId)
    .maybeSingle()
    .throwOnError();
  if (!target) throw notFound('Review not found.');
  let changed: boolean;
  try {
    const { data } = await supabaseAdmin
      .rpc('moderate_review', {
        p_review_id: reviewId,
        p_status: status,
        p_reason: reason,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    changed = data;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Review not found.');
    throw err;
  }
  if (changed) invalidateRatings(target.store_id);
  return { review: await readManagedReview(reviewId), changed };
}

/**
 * What the owner sees of reviewing each of their orders (OrderDto.review): their review, or until when they may write
 * one (collected, inside review_window_days, the `reviews` flag on for them), or nothing. Orders not listed get null.
 */
export async function ownerReviews(
  user: AuthUser,
  orders: { id: string; store_id: string; status: string; pickup_verified_at: string | null }[],
  now = Date.now(),
): Promise<Map<string, OrderReviewDto | null>> {
  const collected = orders.filter((o) => o.status === 'COLLECTED');
  if (collected.length === 0) return new Map();
  const [{ data: reviews }, { review_window_days: days }] = await Promise.all([
    supabaseAdmin
      .from('store_reviews')
      .select(
        'id, order_id, rating, comment, tags, created_at, items:item_ratings (order_item_id, rating)',
      )
      .eq('user_id', user.id)
      .in(
        'order_id',
        collected.map((o) => o.id),
      )
      .throwOnError(),
    getSettings(),
  ]);
  const byOrder = new Map(reviews.map((r) => [r.order_id, r]));
  const entries = await Promise.all(
    collected.map(async (order): Promise<[string, OrderReviewDto | null]> => {
      const review = byOrder.get(order.id);
      if (review) {
        const until = editableUntilOf(review.created_at, order.pickup_verified_at, days);
        return [
          order.id,
          {
            id: review.id,
            rating: review.rating,
            // The whole review, so a change after a reload starts from what was sent (a change replaces it whole).
            comment: review.comment,
            tags: review.tags,
            items: review.items.map((i) => ({
              orderItemId: i.order_item_id,
              liked: i.rating === 5,
            })),
            editableUntil: until.toISOString(),
          },
        ];
      }
      const until =
        order.pickup_verified_at && Date.parse(order.pickup_verified_at) + days * DAY_MS;
      if (!until || until <= now) return [order.id, null];
      const on = await isEnabled('reviews', {
        storeId: order.store_id,
        userId: user.id,
        role: user.role,
      });
      return [order.id, on ? { id: null, until: new Date(until).toISOString() } : null];
    }),
  );
  return new Map(entries);
}

/**
 * The shown scores (P7.5), read inside the cached store, store-list and menu loads: every review write drops those
 * entries (review.service invalidateRatings), and a settings change drops every entry.
 */
async function scores(entityType: 'store' | 'menu_item', ids: string[]) {
  if (ids.length === 0) return { totals: new Map<string, never>(), settings: null };
  // In slices: a whole menu's ids in one filter made the URL too long and the menu a 500 (menu-cap.test.ts).
  const [pages, s] = await Promise.all([
    Promise.all(
      chunked(ids).map(async (slice) => {
        const { data } = await supabaseAdmin
          .from('rating_aggregates')
          .select('entity_id, rating_count, rating_sum')
          .eq('entity_type', entityType)
          .in('entity_id', slice)
          .throwOnError();
        return data;
      }),
    ),
    getSettings(),
  ]);
  const data = pages.flat();
  const settings: RatingSettings = {
    ratingMinCount: s.rating_min_count,
    ratingPriorMean: s.rating_prior_mean,
    ratingPriorWeight: s.rating_prior_weight,
  };
  return { totals: new Map(data.map((row) => [row.entity_id, row])), settings };
}

/** Each café's shown stars; null for one under rating_min_count (or with none). */
export async function storeRatings(ids: string[]): Promise<Map<string, StoreRatingDto | null>> {
  const { totals, settings } = await scores('store', ids);
  return new Map(
    ids.map((id) => {
      const row = totals.get(id);
      return [id, row && settings ? storeRating(row.rating_count, row.rating_sum, settings) : null];
    }),
  );
}

/** Each dish's share of thumbs up; null for one under rating_min_count (or with none). */
export async function itemsLiked(ids: string[]): Promise<Map<string, number | null>> {
  const { totals, settings } = await scores('menu_item', ids);
  return new Map(
    ids.map((id) => {
      const row = totals.get(id);
      return [
        id,
        row && settings ? likedPercent(row.rating_count, row.rating_sum, settings) : null,
      ];
    }),
  );
}

/** Whether the order has a review, whatever its status (the rating prompt is not sent then). */
export async function orderHasReview(orderId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('store_reviews')
    .select('id')
    .eq('order_id', orderId)
    .maybeSingle()
    .throwOnError();
  return data !== null;
}
