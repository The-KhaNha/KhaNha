import { useState, type FormEvent } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { Textarea } from '../../components/Input';
import { Sheet } from '../../components/Sheet';
import { StarInput } from '../../components/StarInput';
import { cn } from '../../lib/cn';
import { ApiError } from '../../services/api';
import { submitReview } from '../../services/reviews';
import type { Order, Review } from '../../types/api';
import { VALIDATION } from '../config/fallbacks';
import { draftFrom, reviewFailure, reviewInput, tagLabel } from './reviewRules';

interface ReviewSheetProps {
  order: Order;
  onSent: (review: Review) => void;
  /** The server refused for good (window over): read the order again. */
  onRefused: () => void;
  onClose: () => void;
}

const { commentMax, tags } = VALIDATION.review;

const chip =
  'inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const chipState = (on: boolean) =>
  on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-surface text-muted';

export function ReviewSheet({ order, onSent, onRefused, onClose }: ReviewSheetProps) {
  const [draft, setDraft] = useState(() => draftFrom(order.review ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; closed: boolean } | null>(null);
  const [missing, setMissing] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || error?.closed) return;
    if (draft.rating === 0) return setMissing(true);
    setBusy(true);
    setError(null);
    try {
      onSent(await submitReview(order.id, reviewInput(draft, order.items)));
      onClose();
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      const failure = reviewFailure(err.code, err.message);
      setError(failure);
      if (failure.closed) onRefused();
    } finally {
      setBusy(false);
    }
  }

  const thumb = (lineId: string, liked: boolean) =>
    setDraft((d) => {
      const next = { ...d.liked };
      // A second tap takes the thumb back.
      if (next[lineId] === liked) delete next[lineId];
      else next[lineId] = liked;
      return { ...d, liked: next };
    });

  return (
    <Sheet
      labelledBy="review-title"
      onClose={onClose}
      locked={busy}
      className="max-h-[90dvh] overflow-y-auto"
    >
      <h2 id="review-title" className="text-title font-extrabold leading-tight">
        Rate your order
      </h2>
      <form onSubmit={submit} noValidate className="mt-3 space-y-4">
        <div>
          <StarInput
            label={`How was ${order.store.name}?`}
            name="rating"
            value={draft.rating}
            disabled={busy}
            required
            onChange={(rating) => {
              setMissing(false);
              setDraft((d) => ({ ...d, rating }));
            }}
          />
          {missing && (
            <p role="alert" className="text-sm font-semibold text-brand-700">
              Choose a star rating first.
            </p>
          )}
        </div>

        <ul className="divide-y divide-line/70">
          {order.items.map((line) => (
            <li key={line.id} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 text-body wrap-anywhere">{line.name}</span>
              <span className="flex shrink-0">
                {[true, false].map((liked) => {
                  const on = draft.liked[line.id] === liked;
                  const Icon = liked ? ThumbsUp : ThumbsDown;
                  return (
                    <IconButton
                      key={String(liked)}
                      label={`${liked ? 'Liked' : 'Did not like'} ${line.name}`}
                      aria-pressed={on}
                      disabled={busy}
                      onClick={() => thumb(line.id, liked)}
                      className={on ? 'bg-brand-50 text-brand-700' : undefined}
                      icon={<Icon className={cn('h-5 w-5', on && 'fill-current')} aria-hidden />}
                    />
                  );
                })}
              </span>
            </li>
          ))}
        </ul>

        <div role="group" aria-label="What stood out?" className="flex flex-wrap gap-2">
          {tags.map((tag) => {
            const on = draft.tags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={on}
                disabled={busy}
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    tags: on ? d.tags.filter((t) => t !== tag) : [...d.tags, tag],
                  }))
                }
                className={cn(chip, chipState(on))}
              >
                {tagLabel(tag)}
              </button>
            );
          })}
        </div>

        <Textarea
          label="Comment (optional)"
          hint={`${draft.comment.length}/${commentMax}`}
          rows={3}
          maxLength={commentMax}
          value={draft.comment}
          disabled={busy}
          onChange={(e) => setDraft((d) => ({ ...d, comment: e.target.value }))}
        />

        {error && (
          <p role="alert" className="text-sm font-semibold text-brand-700">
            {error.text}
          </p>
        )}
        <div className="space-y-2 pb-2">
          {!error?.closed && (
            <Button type="submit" size="lg" fullWidth loading={busy}>
              Send rating
            </Button>
          )}
          <Button size="lg" fullWidth variant="secondary" disabled={busy} onClick={onClose}>
            {error?.closed ? 'Close' : 'Cancel'}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
