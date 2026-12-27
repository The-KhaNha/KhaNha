import { useState } from 'react';
import { Flag } from 'lucide-react';
import { Button } from '../components/Button';
import { RATINGS } from '../features/reviews/manageReviewRules';
import { ReasonSheet } from '../features/reviews/ReasonSheet';
import { ReviewList } from '../features/reviews/ReviewList';
import { useReviewPages } from '../features/reviews/useReviewPages';
import { useT } from '../lib/i18n';
import { fetchManagedReviews, reportReview } from '../services/reviewModeration';
import type { StoreSummary } from '../types/api';

/** `/manage/:storeSlug/reviews` (`reviews.manage`): what customers wrote about this store, with Report. */
export function ManageReviewsTab({ store }: { store: Pick<StoreSummary, 'id'> }) {
  const t = useT();
  const [rating, setRating] = useState<number | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  // The server filters, so every page of one rating is that rating; each filter is its own read.
  const read = useReviewPages(`reviews:manage:${store.id}:${rating ?? 'all'}`, (cursor) =>
    fetchManagedReviews(store.id, rating, cursor),
  );
  const rows = read.data?.reviews ?? [];
  return (
    <div className="space-y-3 pt-4">
      <h2 className="text-lg font-extrabold">{t('Reviews')}</h2>
      <div role="group" aria-label={t('Filter by rating')} className="flex flex-wrap gap-1">
        {[null, ...RATINGS].map((value) => (
          <Button
            key={value ?? 'all'}
            variant={value === rating ? 'primary' : 'secondary'}
            aria-pressed={value === rating}
            aria-label={
              value === null ? undefined : t('{rating} out of 5 stars', { rating: value })
            }
            onClick={() => setRating(value)}
          >
            {value === null ? t('All') : `${value} ★`}
          </Button>
        ))}
      </div>
      <ReviewList
        read={read}
        rows={rows}
        emptyTitle={rating === null ? t('No reviews yet.') : t('No reviews with this rating.')}
        actions={(review) =>
          review.status === 'PUBLISHED' && (
            <Button variant="secondary" fullWidth onClick={() => setReporting(review.id)}>
              <Flag className="h-4 w-4" aria-hidden />
              {t('Report')}
            </Button>
          )
        }
      />
      {reporting && (
        <ReasonSheet
          title={t('Report this review')}
          text={t('It is hidden from customers until an admin decides.')}
          confirmLabel={t('Send report')}
          tone="primary"
          onClose={() => setReporting(null)}
          onSubmit={async (reason) => {
            const saved = await reportReview(store.id, reporting, reason);
            // The server's copy replaces the row, so the pages already loaded stay. The customer may have
            // changed the rating meanwhile: a row that no longer matches the filter leaves the list.
            read.mutate((shown) => ({
              ...shown,
              reviews: shown.reviews
                .map((r) => (r.id === saved.id ? saved : r))
                .filter((r) => rating === null || r.rating === rating),
            }));
          }}
        />
      )}
    </div>
  );
}
