import { useState } from 'react';
import { Button } from '../../components/Button';
import type { ManagedReview } from '../../types/api';
import { fetchFlaggedReviews, moderateReview } from '../../services/reviewModeration';
import { ReasonSheet } from '../reviews/ReasonSheet';
import { ReviewList } from '../reviews/ReviewList';
import { useReviewPages } from '../reviews/useReviewPages';
import { useMfaRecheck } from './adminGate';

const DECISIONS = {
  PUBLISHED: {
    title: 'Publish this review?',
    text: 'Customers see it again and it counts in the café’s rating.',
    confirmLabel: 'Publish',
    tone: 'primary',
  },
  HIDDEN: {
    title: 'Hide this review?',
    text: 'Customers never see it and it counts nowhere.',
    confirmLabel: 'Hide',
    tone: 'danger',
  },
} as const;

/** Every café's flagged reviews (a café's report, or a blocked word), each to publish or hide with a reason. */
export function FlaggedReviews() {
  const read = useReviewPages('admin:reviews:flagged', fetchFlaggedReviews);
  useMfaRecheck(read.error);
  const [deciding, setDeciding] = useState<{
    review: ManagedReview;
    status: keyof typeof DECISIONS;
  } | null>(null);
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        Reported by a café, or held for a blocked word. Hidden from customers until you decide.
      </p>
      <ReviewList
        read={read}
        rows={read.data?.reviews ?? []}
        emptyTitle="No flagged reviews."
        actions={(review) => {
          return (
            <>
              <p className="text-caption font-semibold">
                <bdi>{review.storeName}</bdi>
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button onClick={() => setDeciding({ review, status: 'PUBLISHED' })}>
                  Publish
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setDeciding({ review, status: 'HIDDEN' })}
                >
                  Hide
                </Button>
              </div>
            </>
          );
        }}
      />
      {deciding && (
        <ReasonSheet
          {...DECISIONS[deciding.status]}
          onClose={() => setDeciding(null)}
          onSubmit={async (reason) => {
            const { id } = await moderateReview(deciding.review.id, deciding.status, reason);
            // Dropped at once (a "Load more" still out must not bring it back), then read again.
            read.mutate((shown) => ({
              ...shown,
              reviews: shown.reviews.filter((r) => r.id !== id),
            }));
            read.reload();
          }}
        />
      )}
    </>
  );
}
