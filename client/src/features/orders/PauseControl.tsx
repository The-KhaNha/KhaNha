import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Store } from '../../types/api';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { useNow } from '../../lib/useNow';
import { ApiError } from '../../services/api';
import { pauseStore, resumeStore } from '../../services/stores';
import { VALIDATION } from '../config/fallbacks';

const PRESETS: { label: string; minutes?: number }[] = [
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '60 min', minutes: 60 },
  { label: 'Until I resume' },
];

// The server's bound, through the parity-tested copy (server/test/unit/limits-parity.safe.test.ts).
const PAUSE_REASON_MAX = VALIDATION.store.pauseReasonMax;

/** What the outage variant offers as the message customers see, until staff edit it. */
const OUTAGE_REASON = 'Taking orders in person only for now';

interface PauseControlProps {
  storeId: string;
  /** undefined while it loads: the button waits, and keeps its place. */
  store?: Store;
  /** The store resource's `mutate`: the tap shows its result at once, a failure puts the old store back. */
  mutate: (updater: (previous: Store) => Store) => void;
  /** The store could not be loaded and nothing is saved: say so and offer a retry, not a silently disabled button. */
  loadFailed?: boolean;
  onRetry?: () => void;
  /**
   * The board cannot reach its settings or orders: "Pause online orders" with the message preset to OUTAGE_REASON, and
   * it works with no store loaded (the pause is a server call; there is simply nothing to show optimistically).
   */
  outage?: boolean;
}

/**
 * Pause new orders (15, 30, 60 minutes or until resumed) with an optional message customers see, and Resume, for the
 * staff header. Instant, with rollback.
 */
export function PauseControl({
  storeId,
  store,
  mutate,
  loadFailed,
  onRetry,
  outage,
}: PauseControlProps) {
  const now = useNow(15_000);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState(outage ? OUTAGE_REASON : '');
  // One request at a time: a late answer must never overwrite a newer change (pause, then Resume at once).
  const [pending, setPending] = useState(false);
  // Every press swaps the buttons, so the pressed one leaves the screen: move focus within the control, never let it
  // fall back to the page (a keyboard or screen-reader user would lose their place).
  const box = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const until = store?.nextChangeAt ? Date.parse(store.nextChangeAt) : null;
  // A timed pause that ran out is over even before the next refresh says so.
  const paused = store?.openState === 'PAUSED' && (until === null || until > now.getTime());
  const minutesLeft = until === null ? null : Math.round((until - now.getTime()) / 60_000);

  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const firstPreset = choosing
      ? box.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
      : null;
    (firstPreset ?? box.current)?.focus();
  }, [choosing, paused]);

  const choose = (open: boolean) => {
    refocus.current = true;
    setChoosing(open);
  };

  async function change(next: Partial<Store>, request: () => Promise<Store>) {
    if ((!store && !outage) || pending) return;
    const previous = store;
    refocus.current = true;
    setPending(true);
    setChoosing(false);
    setError(null);
    if (store) mutate((s) => ({ ...s, ...next }));
    try {
      const saved = await request();
      mutate((s) => ({ ...s, ...saved }));
    } catch (err) {
      if (previous) mutate(() => previous);
      // No answer: the server may have saved it all the same, so ask the store again instead of guessing.
      if (err instanceof ApiError && err.isUnreachable) onRetry?.();
      setError(
        err instanceof ApiError && err.isUnreachable
          ? "No connection: we couldn't confirm the change, so the store is being checked again."
          : err instanceof ApiError
            ? err.message
            : 'Something went wrong.',
      );
    } finally {
      setPending(false);
    }
  }

  const pause = (minutes: number | undefined, at: number) =>
    change(
      {
        openState: 'PAUSED',
        isOpen: false,
        openLabel: 'Paused',
        nextChangeAt: minutes ? new Date(at + minutes * 60_000).toISOString() : null,
      },
      () => {
        const message = reason.trim();
        return pauseStore(storeId, {
          ...(minutes ? { minutes } : {}),
          ...(message ? { reason: message } : {}),
        });
      },
    );
  const resume = () =>
    change({ openState: 'OPEN', isOpen: true, openLabel: null, nextChangeAt: null }, () =>
      resumeStore(storeId),
    );

  return (
    <div
      ref={box}
      role="group"
      aria-label="Pause new orders"
      tabIndex={-1}
      className="flex min-h-11 flex-wrap items-center gap-2 py-1 outline-none"
    >
      {paused ? (
        <>
          <p role="status" className="text-body font-semibold text-gold-700">
            {minutesLeft === null
              ? 'Orders paused until you resume'
              : `Orders paused · ${minutesLeft} min left`}
          </p>
          <Button
            variant="primary"
            disabled={pending}
            onClick={() => void resume()}
            iconLeft={<Play className="h-4 w-4" aria-hidden />}
          >
            Resume
          </Button>
        </>
      ) : choosing ? (
        <div
          role="group"
          aria-label="Pause new orders for"
          className="flex w-full flex-wrap items-center gap-2"
        >
          <Input
            label="Message for customers"
            hint={`${reason.length}/${PAUSE_REASON_MAX}`}
            value={reason}
            maxLength={PAUSE_REASON_MAX}
            placeholder="Optional"
            onChange={(e) => setReason(e.target.value)}
            className="w-full"
          />
          {PRESETS.map((p) => (
            <Button
              key={p.label}
              variant="tint"
              disabled={pending}
              onClick={() => void pause(p.minutes, Date.now())}
            >
              {p.label}
            </Button>
          ))}
          <Button variant="ghost" onClick={() => choose(false)}>
            Cancel
          </Button>
        </div>
      ) : !store && loadFailed && !outage ? (
        <>
          <p role="alert" className="text-xs font-semibold text-cancel-700">
            Couldn't load the store, so pausing is unavailable.
          </p>
          <Button variant="ghost" onClick={onRetry}>
            Retry
          </Button>
        </>
      ) : (
        <Button
          variant="secondary"
          disabled={(!store && !outage) || pending}
          onClick={() => choose(true)}
          iconLeft={<Pause className="h-4 w-4" aria-hidden />}
        >
          {outage ? 'Pause online orders' : 'Pause orders'}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-xs font-semibold text-cancel-700">
          {error}
        </p>
      )}
    </div>
  );
}
