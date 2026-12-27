import type { PublicReviewsPage, Review, ReviewInput } from '../types/api';
import { request } from './api';

/**
 * Rates a collected order, or changes the rating within 24 hours (409 `REVIEW_EXISTS` after that, `REVIEW_NOT_ALLOWED`
 * when the order cannot be rated). A change replaces the comment, tags and thumbs whole.
 */
export async function submitReview(orderId: string, input: ReviewInput): Promise<Review> {
  const { review } = await request<{ review: Review }>(
    `/orders/${encodeURIComponent(orderId)}/review`,
    { method: 'POST', body: input },
  );
  return review;
}

/** A café's published reviews, newest first, 20 a page; public. */
export const fetchStoreReviews = (storeRef: string, cursor?: string) =>
  request<PublicReviewsPage>(
    `/stores/${encodeURIComponent(storeRef)}/reviews${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    { auth: false },
  );
