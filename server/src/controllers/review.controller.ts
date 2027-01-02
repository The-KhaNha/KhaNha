import type { RequestHandler } from 'express';
import { currentStore, currentUser, requestContext } from '../middleware/auth';
import type {
  ListManagedReviewsQuery,
  ListPublicReviewsQuery,
  ModerateReviewInput,
  ReportReviewInput,
  SubmitReviewInput,
} from '../schemas/review.schema';
import * as reviewService from '../services/review.service';
import * as storeService from '../services/store.service';
import type { BodyHandler, QueryHandler } from '../types/http';
import { toReviewDto } from '../utils/insightSerializers';

/** POST /api/orders/:id/review: 201 for a new review, 200 for a change or a repeat. Never cached: it is the caller's. */
export const submitReview: BodyHandler<SubmitReviewInput, { id: string }> = async (req, res) => {
  const { review, outcome, editableUntil } = await reviewService.submitReview(
    currentUser(req),
    req.params.id,
    req.body,
    requestContext(req),
  );
  req.log.info(
    { reviewId: review.id, orderId: review.order_id, outcome, status: review.status },
    'Review written',
  );
  res
    .status(outcome === 'submitted' ? 201 : 200)
    .set('Cache-Control', 'no-store')
    .json({ review: toReviewDto(review, editableUntil) });
};

/** GET /api/stores/:storeRef/reviews: public, published only; a store not trading is 404. */
export const listPublicReviews: RequestHandler = async (req, res) => {
  const { cursor } = req.query as ListPublicReviewsQuery;
  const store = await storeService.getActiveStore(
    await storeService.resolveStoreRef(String(req.params.storeRef)),
  );
  res.json(await reviewService.listPublicReviews(store.id, cursor));
};

/** GET /api/stores/:storeId/reviews/manage, after requireStore('reviews.manage'): every status, the reports too. */
export const listStoreReviews: QueryHandler<ListManagedReviewsQuery> = async (req, res) => {
  const { status, rating, cursor } = req.query;
  res.json(
    await reviewService.listManagedReviews(
      { storeId: currentStore(req).id, status, rating },
      cursor,
    ),
  );
};

/** POST /api/stores/:storeId/reviews/:reviewId/report, after requireStore('reviews.manage'): 200 whether or not new. */
export const reportReview: BodyHandler<ReportReviewInput, { reviewId: string }> = async (
  req,
  res,
) => {
  const storeId = currentStore(req).id;
  const { review, changed } = await reviewService.reportReview(
    storeId,
    req.params.reviewId,
    req.body.reason,
    requestContext(req),
  );
  // Never the reason: it is free text.
  req.log.info({ reviewId: review.id, storeId, changed }, 'Review reported');
  res.json({ review });
};

/** GET /api/admin/reviews: the platform's queue, FLAGGED unless another status is asked for. */
export const listAdminReviews: QueryHandler<ListManagedReviewsQuery> = async (req, res) => {
  const { status = 'FLAGGED', rating, cursor } = req.query;
  res.json(await reviewService.listManagedReviews({ status, rating }, cursor));
};

/** PATCH /api/admin/reviews/:id: publish or hide, with a reason; 200 whether or not it changed. */
export const moderateReview: BodyHandler<ModerateReviewInput, { id: string }> = async (
  req,
  res,
) => {
  const { review, changed } = await reviewService.moderateReview(
    req.params.id,
    req.body.status,
    req.body.reason,
    requestContext(req),
  );
  req.log.info(
    { reviewId: review.id, storeId: review.storeId, status: review.status, changed },
    'Review moderated',
  );
  res.json({ review });
};
