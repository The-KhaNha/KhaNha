import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Store } from '../../types/api';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { tr, useT } from '../../lib/i18n';
import { useNow } from '../../lib/useNow';
import { errorText } from '../../lib/errorText';
import { ApiError } from '../../services/api';
import { pauseStore, resumeStore } from '../../services/stores';
import { VALIDATION } from '../config/fallbacks';

const PRESETS: { label: string; minutes?: number }[] = [
  { label: tr('15 min'), minutes: 15 },
  { label: tr('30 min'), minutes: 30 },
  { label: tr('60 min'), minutes: 60 },
  { label: tr('Until I resume') },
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
  const t = useT();
  const now = useNow(15_000);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState(outage ? OUTAGE_REASON : '');
  // One request at a time: a late answer must never overwrite a newer change (pause, then Resume at once).
  const [pending, setPending] = useState(false);
  // The outage variant may pause with no store loaded: the answer is then the only store it has to show.
  const [answered, setAnswered] = useState<Store | null>(null);
  const current = store ?? answered;
  // Every press swaps the buttons, so the pressed one leaves the screen: move focus within the control, never let it
  // fall back to the page (a keyboard or screen-reader user would lose their place).
  const box = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const until = current?.nextChangeAt ? Date.parse(current.nextChangeAt) : null;
  // A timed pause that ran out is over even before the next refresh says so.
  const paused = current?.openState === 'PAUSED' && (until === null || until > now.getTime());
  const minutesLeft = until === null ? null : Math.round((until - now.getTime()) / 60_000);
  // The outage variant pauses with no store loaded; the normal one needs it for the optimistic update.
  const unavailable = !store && !outage;

  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    // The message field comes first in the panel, so keyboard and screen-reader users reach it before the presets.
    const first = choosing
      ? box.current?.querySelector<HTMLElement>('input, button:not(:disabled)')
      : null;
    (first ?? box.current)?.focus();
  }, [choosing, paused]);

  const choose = (open: boolean) => {
    refocus.current = true;
    setChoosing(open);
  };

  async function change(next: Partial<Store>, request: () => Promise<Store>) {
    if (unavailable || pending) return;
    const previous = store;
    refocus.current = true;
    setPending(true);
    setChoosing(false);
    setError(null);
    // One object, so a rollback can tell whether the store is still this optimistic state or another control changed it.
    const optimistic = store ? { ...store, ...next } : null;
    if (optimistic) mutate(() => optimistic);
    try {
      const saved = await request();
      mutate((s) => ({ ...s, ...saved }));
      setAnswered(saved);
    } catch (err) {
      // The header and outage controls each run their own request: a failure must not undo the other's success.
      if (previous) mutate((s) => (s === optimistic ? previous : s));
      // No answer: the server may have saved it all the same, so ask the store again instead of guessing.
      if (err instanceof ApiError && err.isUnreachable) onRetry?.();
      setError(
        err instanceof ApiError && err.isUnreachable
          ? tr(
              "No connection: we couldn't confirm the change, so the store is being checked again.",
            )
          : errorText(err, tr('Something went wrong.')),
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
      aria-label={t('Pause new orders')}
      tabIndex={-1}
      className="flex min-h-11 flex-wrap items-center gap-2 py-1 outline-none"
    >
      {paused ? (
        <>
          <p role="status" className="text-body font-semibold text-gold-700">
            {minutesLeft === null
              ? t('Orders paused until you resume')
              : t('Orders paused · {n} min left', { n: minutesLeft })}
          </p>
          <Button
            data-testid="journey-resume"
            variant="primary"
            disabled={pending}
            onClick={() => void resume()}
            iconLeft={<Play className="h-4 w-4" aria-hidden />}
          >
            {t('Resume')}
          </Button>
        </>
      ) : choosing ? (
        <div
          role="group"
          aria-label={t('Pause new orders for')}
          className="flex w-full flex-wrap items-center gap-2"
        >
          <Input
            label={t('Message for customers')}
            hint={`${reason.length}/${PAUSE_REASON_MAX}`}
            value={reason}
            maxLength={PAUSE_REASON_MAX}
            placeholder={t('Optional')}
            onChange={(e) => setReason(e.target.value)}
            className="w-full"
          />
          {PRESETS.map((p) => (
            <Button
              data-testid="journey-pause-for"
              key={p.label}
              variant="tint"
              disabled={pending}
              onClick={() => void pause(p.minutes, Date.now())}
            >
              {t(p.label)}
            </Button>
          ))}
          <Button variant="ghost" onClick={() => choose(false)}>
            {t('Cancel')}
          </Button>
        </div>
      ) : unavailable && loadFailed ? (
        <>
          <p role="alert" className="text-xs font-semibold text-cancel-700">
            {t("Couldn't load the store, so pausing is unavailable.")}
          </p>
          <Button variant="ghost" onClick={onRetry}>
            {t('Retry')}
          </Button>
        </>
      ) : (
        <Button
          data-testid="journey-pause"
          wrap
          variant="secondary"
          disabled={unavailable || pending}
          onClick={() => choose(true)}
          iconLeft={<Pause className="h-4 w-4" aria-hidden />}
        >
          {outage ? t('Pause online orders') : t('Pause orders')}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-xs font-semibold text-cancel-700">
          {t(error)}
        </p>
      )}
    </div>
  );
}
