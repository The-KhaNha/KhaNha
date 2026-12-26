import type { ManagedReview, ManagedReviewsPage } from '../types/api';
import { request } from './api';

const id = encodeURIComponent;
const after = (cursor?: string) => (cursor ? `?cursor=${id(cursor)}` : '');

/** A café's reviews at every status, newest first (`reviews.manage`); `rating` keeps one star count. */
export const fetchManagedReviews = (storeId: string, rating: number | null, cursor?: string) => {
  const query = new URLSearchParams();
  if (rating !== null) query.set('rating', String(rating));
  if (cursor) query.set('cursor', cursor);
  const qs = query.toString();
  return request<ManagedReviewsPage>(`/stores/${id(storeId)}/reviews/manage${qs ? `?${qs}` : ''}`);
};

/** Hands a published review to an admin; it leaves the public list until they decide. A repeat changes nothing. */
export const reportReview = async (
  storeId: string,
  reviewId: string,
  reason: string,
): Promise<ManagedReview> =>
  (
    await request<{ review: ManagedReview }>(
      `/stores/${id(storeId)}/reviews/${id(reviewId)}/report`,
      { method: 'POST', body: { reason } },
    )
  ).review;

/** Every café's FLAGGED reviews (the server's default status for an admin). */
export const fetchFlaggedReviews = (cursor?: string) =>
  request<ManagedReviewsPage>(`/admin/reviews${after(cursor)}`);

export const moderateReview = async (
  reviewId: string,
  status: 'PUBLISHED' | 'HIDDEN',
  reason: string,
): Promise<ManagedReview> =>
  (
    await request<{ review: ManagedReview }>(`/admin/reviews/${id(reviewId)}`, {
      method: 'PATCH',
      body: { status, reason },
    })
  ).review;
