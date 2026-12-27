import { useState } from 'react';
import { Star } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Stars } from '../../components/Stars';
import { TimeText } from '../../components/TimeText';
import { useNow } from '../../lib/useNow';
import type { Order, OrderReview } from '../../types/api';
import { ReviewSheet } from './ReviewSheet';
import { reviewCardState } from './reviewRules';

interface ReviewCardProps {
  order: Order;
  /** The review was sent: the order's `review` as it now is. */
  onSent: (review: OrderReview) => void;
  onRefused: () => void;
}

/** A collected order's rating: the invitation, or the stars given with "Change" while the 24 hours run. */
export function ReviewCard({ order, onSent, onRefused }: ReviewCardProps) {
  const [open, setOpen] = useState(false);
  // Only the answer to a send says a review waits for a check; the order does not carry its status.
  const [flagged, setFlagged] = useState(false);
  const state = reviewCardState(order.status, order.review, useNow(60_000));

  return (
    <>
      {state && (
        <Card padding="lg">
          {state.kind === 'rate' ? (
            <>
              <h3 className="eyebrow text-muted">How was it?</h3>
              <Button
                fullWidth
                size="lg"
                className="mt-3"
                iconLeft={<Star className="h-5 w-5" aria-hidden />}
                onClick={() => setOpen(true)}
              >
                Rate your order
              </Button>
            </>
          ) : (
            <>
              <h3 className="eyebrow text-muted">Your rating</h3>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <Stars value={state.rating} />
                {state.editableUntil && (
                  <Button variant="ghost" onClick={() => setOpen(true)}>
                    Change rating
                  </Button>
                )}
              </div>
              {flagged && (
                <p className="mt-2 text-caption text-muted">Your review will show after a check.</p>
              )}
              {state.editableUntil && (
                <p className="mt-1 text-caption text-muted">
                  You can change it until <TimeText iso={state.editableUntil} withDay />.
                </p>
              )}
            </>
          )}
        </Card>
      )}
      {/* Outside the card: a refusal can take the card away while the sheet is still saying why. */}
      {open && (
        <ReviewSheet
          order={order}
          onSent={(review) => {
            setFlagged(review.status === 'FLAGGED');
            const { id, rating, comment, tags, items, editableUntil } = review;
            onSent({ id, rating, comment, tags, items, editableUntil });
          }}
          onRefused={onRefused}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
