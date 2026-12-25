import { currentUser, requestContext } from '../middleware/auth';
import type { SubmitReviewInput } from '../schemas/review.schema';
import * as reviewService from '../services/review.service';
import type { BodyHandler } from '../types/http';
import { toReviewDto } from '../utils/serializers';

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
