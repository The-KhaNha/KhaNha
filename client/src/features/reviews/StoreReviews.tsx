import { useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { Stars } from '../../components/Stars';
import { TimeText } from '../../components/TimeText';
import { useResource } from '../../lib/useResource';
import { fetchStoreReviews } from '../../services/reviews';
import type { PublicReview } from '../../types/api';
import { tagLabel } from './reviewRules';

/** The store page's published reviews, newest first. */
export function StoreReviews({ storeRef }: { storeRef: string }) {
  return (
    <section className="mt-8" aria-labelledby="reviews-heading">
      <h2 id="reviews-heading" className="eyebrow text-muted">
        Reviews
      </h2>
      <div className="mt-3 space-y-3">
        <ReviewsPage key={storeRef} storeRef={storeRef} />
      </div>
    </section>
  );
}

/**
 * One page, with the next one mounted under it on "Show more": each has its own skeleton, error and retry. Not
 * persisted: a review an admin hides must not show again from this phone's storage.
 */
function ReviewsPage({ storeRef, cursor }: { storeRef: string; cursor?: string }) {
  const { data, error, reload } = useResource(() => fetchStoreReviews(storeRef, cursor), {
    key: `store-reviews:${storeRef}:${cursor ?? ''}`,
  });
  const [more, setMore] = useState(false);

  if (!data) {
    return error ? (
      <ErrorState
        compact
        title="Unable to load the reviews."
        message={error.message}
        onRetry={reload}
        unreachable={error.isUnreachable}
        code={error.code}
      />
    ) : (
      <div aria-busy aria-label="Loading reviews" className="space-y-3">
        {[0, 1].map((i) => (
          <Card key={i} padding="lg">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-3 h-4 w-full" />
          </Card>
        ))}
      </div>
    );
  }
  if (!cursor && data.reviews.length === 0) {
    return (
      <EmptyState
        icon={MessageSquareText}
        title="No reviews yet."
        description="Collected orders can be rated from their order page."
        className="py-8"
      />
    );
  }
  return (
    <>
      {data.reviews.map((review) => (
        <ReviewItem key={review.id} review={review} />
      ))}
      {data.nextCursor &&
        (more ? (
          <ReviewsPage storeRef={storeRef} cursor={data.nextCursor} />
        ) : (
          <Button variant="secondary" fullWidth onClick={() => setMore(true)}>
            Show more reviews
          </Button>
        ))}
    </>
  );
}

function ReviewItem({ review }: { review: PublicReview }) {
  return (
    <Card as="article" padding="lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Stars value={review.rating} />
        <TimeText iso={review.createdAt} withDay className="text-caption text-muted" />
      </div>
      <p className="mt-1 text-sm font-semibold wrap-anywhere">
        <bdi>{review.author}</bdi>
      </p>
      {review.comment && (
        <p className="mt-2 whitespace-pre-line text-body wrap-anywhere">
          <bdi>{review.comment}</bdi>
        </p>
      )}
      {review.tags.length > 0 && (
        <p className="mt-2 text-caption text-muted">{review.tags.map(tagLabel).join(' · ')}</p>
      )}
      {review.items.length > 0 && (
        <p className="mt-1 text-caption text-muted wrap-anywhere">
          {review.items.map((i) => `${i.liked ? 'Liked' : 'Did not like'} ${i.name}`).join(' · ')}
        </p>
      )}
    </Card>
  );
}
