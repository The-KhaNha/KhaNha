import type { ReactNode } from 'react';
import { MessageSquare, Star } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Pill } from '../../components/Pill';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { useT } from '../../lib/i18n';
import type { ManagedReview } from '../../types/api';
import { STATUS_PILLS, tagLabel } from './manageReviewRules';
import type { useReviewPages } from './useReviewPages';

function ReviewCard({ review, children }: { review: ManagedReview; children?: ReactNode }) {
  const t = useT();
  const status = STATUS_PILLS[review.status];
  return (
    <Card as="article" padding="lg" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* ponytail: swap for components/Stars once the rating sheet's PR is in. */}
        <p
          role="img"
          aria-label={t('{rating} out of 5 stars', { rating: review.rating })}
          className="flex items-center gap-1 text-lg font-extrabold tabular-nums"
        >
          <Star className="h-5 w-5 fill-gold-500 text-gold-500" aria-hidden />
          {review.rating}
        </p>
        <Pill tone={status.tone}>{t(status.label)}</Pill>
      </div>
      <p className="text-caption text-muted">
        <bdi>{review.author}</bdi>
        {' · '}
        <TimeText iso={review.createdAt} withDay />
      </p>
      {review.comment && (
        <p className="wrap-anywhere whitespace-pre-line text-body">
          <bdi>{review.comment}</bdi>
        </p>
      )}
      {review.tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {review.tags.map((tag) => (
            <li key={tag}>
              <Pill tone="neutral">{t(tagLabel(tag))}</Pill>
            </li>
          ))}
        </ul>
      )}
      {review.reported && (
        <p className="wrap-anywhere text-caption font-semibold text-brand-700">
          {t('Reported: {reason}', { reason: review.reported.reason })}
        </p>
      )}
      {review.moderated && (
        <p className="wrap-anywhere text-caption text-muted">
          {t("Admin's reason: {reason}", { reason: review.moderated.reason })}
        </p>
      )}
      {children}
    </Card>
  );
}

/**
 * The reviews a manager or an admin moderates: skeleton, error with retry, empty, the cards and "Load more". The caller
 * owns the read (`useReviewPages`), the rows it shows of it, and each card's actions.
 */
export function ReviewList({
  read,
  rows,
  emptyTitle,
  actions,
}: {
  read: ReturnType<typeof useReviewPages>;
  rows: ManagedReview[];
  emptyTitle: string;
  actions: (review: ManagedReview) => ReactNode;
}) {
  const t = useT();
  const { data, isLoading, error, reload, loadMore, loadingMore, moreError } = read;
  if (isLoading)
    return (
      <div className="space-y-3" aria-busy aria-label={t('Loading reviews')}>
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
    );
  if (!data)
    return (
      <ErrorState
        compact
        title={t("We couldn't load the reviews.")}
        message={error?.message}
        onRetry={reload}
        unreachable={error?.isUnreachable}
        code={error?.code}
      />
    );
  const cursor = data.nextCursor;
  return (
    <div className="space-y-3">
      {error && (
        <ErrorState
          compact
          title={t('Showing the saved list')}
          message={t("We couldn't refresh it just now.")}
          retryLabel={t('Retry')}
          onRetry={reload}
          unreachable={error.isUnreachable}
        />
      )}
      {rows.length === 0 ? (
        <EmptyState icon={MessageSquare} tone="neutral" title={emptyTitle} />
      ) : (
        rows.map((review) => (
          <ReviewCard key={review.id} review={review}>
            {actions(review)}
          </ReviewCard>
        ))
      )}
      {moreError && (
        <p role="alert" className="text-sm font-semibold text-brand-700">
          {t(moreError)}
        </p>
      )}
      {cursor !== null && (
        <Button
          variant="secondary"
          fullWidth
          loading={loadingMore}
          onClick={() => void loadMore(cursor)}
        >
          {moreError ? t('Try again') : t('Load more')}
        </Button>
      )}
    </div>
  );
}
