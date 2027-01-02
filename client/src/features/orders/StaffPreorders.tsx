import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Order, StoreRun } from '../../types/api';
import { ApiError } from '../../services/api';
import { moveRun } from '../../services/preOrders';
import { cn } from '../../lib/cn';
import { errorText } from '../../lib/errorText';
import { formatDayTime } from '../../lib/format';
import { tr, useT } from '../../lib/i18n';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { StaffPrepList } from './StaffPrepList';
import { TILE_GRID } from './staffBoardRules';

interface StaffPreordersProps {
  storeId: string;
  /** null until the first fetch succeeds. */
  runs: StoreRun[] | null;
  /** The orders of runs before their cutoff, after the board's search. */
  waiting: Order[];
  searching: boolean;
  error: ApiError | null;
  /** The board has lost the server: a batch move would only fail. */
  offline: boolean;
  onRetry: () => void;
  onMoved: () => void;
  /** The board's ticket list. */
  /** The board's ticket list; `waiting` drops the step forward (a pre-order starts with its batch). */
  cards: (orders: Order[], waiting?: boolean) => ReactNode;
}

/**
 * The board's pre-orders: before a run's cutoff, a collapsed lane holding its tickets; after it, the run's prep list
 * and batch buttons (its tickets are then in the live lanes).
 */
export function StaffPreorders({
  storeId,
  runs,
  waiting,
  searching,
  error,
  offline,
  onRetry,
  onMoved,
  cards,
}: StaffPreordersProps) {
  const t = useT();
  // Shown over an earlier answer too: what is listed below it may be out of date.
  const failed = error && (
    <ErrorState
      compact
      title={t('Unable to load pre-orders.')}
      message={error.message}
      onRetry={onRetry}
      retryLabel={t('Retry')}
      unreachable={error.isUnreachable}
      className="mb-4"
    />
  );
  if (!runs) {
    if (failed) return failed;
    // Held out of the live lanes until the runs say which have reached their cutoff.
    return waiting.length > 0 ? <Skeleton className="mb-4 h-16 rounded-card" /> : null;
  }
  const open = runs.filter((run) => !run.closed);
  const closed = runs.filter((run) => run.closed && run.orders.total > 0);
  if (open.length === 0 && closed.length === 0) return failed;

  return (
    <section
      data-testid="journey-preorder-lane"
      aria-label={t('Pre-orders')}
      className="mb-4 space-y-3"
    >
      <h2 className="text-sm font-bold text-ink">{t('Pre-orders')}</h2>
      {failed}
      {closed.map((run) => (
        <ClosedRun key={run.id} storeId={storeId} run={run} offline={offline} onMoved={onMoved} />
      ))}
      {open.map((run) => (
        <OpenRun
          key={run.id}
          run={run}
          orders={waiting.filter((order) => order.preorder?.runId === run.id)}
          searching={searching}
          cards={cards}
        />
      ))}
    </section>
  );
}

function OpenRun({
  run,
  orders,
  searching,
  cards,
}: {
  run: StoreRun;
  orders: Order[];
  searching: boolean;
  cards: StaffPreordersProps['cards'];
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  // A search that finds a ticket in here shows it.
  const shown = expanded || (searching && orders.length > 0);
  const values = {
    name: run.name,
    time: formatDayTime(run.pickupFrom, new Date(), t),
    n: run.orders.total,
  };
  return (
    <Card padding="sm">
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setExpanded(!shown)}
        className="flex min-h-11 w-full items-center gap-2 text-left text-sm font-semibold text-ink"
      >
        <span className="min-w-0 flex-1 wrap-anywhere">
          {run.orders.total === 1
            ? t('{name} · {time} · 1 order so far', values)
            : t('{name} · {time} · {n} orders so far', values)}
        </span>
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 text-muted', shown && 'rotate-180')}
          aria-hidden
        />
      </button>
      {shown && orders.length > 0 && (
        <div className={cn('mt-3', TILE_GRID)}>{cards(orders, true)}</div>
      )}
    </Card>
  );
}

const MOVES = {
  PREPARING: {
    label: tr('Start batch'),
    title: tr('Start the whole batch?'),
    text: tr('Every new order of {name} moves to Preparing.'),
  },
  READY: {
    label: tr('Batch ready'),
    title: tr('Is the whole batch ready?'),
    text: tr('Every order of {name} being prepared moves to Ready, and its customer is told.'),
  },
} as const;

function ClosedRun({
  storeId,
  run,
  offline,
  onMoved,
}: {
  storeId: string;
  run: StoreRun;
  offline: boolean;
  onMoved: () => void;
}) {
  const t = useT();
  const { placed, preparing, ready, total } = run.orders;
  // Open while there is something left to cook.
  const [listShown, setListShown] = useState(placed + preparing > 0);
  const [asking, setAsking] = useState<keyof typeof MOVES | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function move(status: keyof typeof MOVES) {
    setBusy(true);
    setFailure(null);
    try {
      await moveRun(storeId, run.id, status);
    } catch (err) {
      setFailure(errorText(err, tr('Something went wrong.')));
    }
    setBusy(false);
    setAsking(null);
    // Also after a failure: the answer may have been lost, or the run may have changed.
    onMoved();
  }

  return (
    <Card as="article">
      <h3 className="text-body font-extrabold wrap-anywhere text-ink">
        {run.name} · {formatDayTime(run.pickupFrom, new Date(), t)}
      </h3>
      <p className="mt-1 text-caption text-muted">
        {t('{total} in the batch: {placed} new, {preparing} preparing, {ready} ready', {
          total,
          placed,
          preparing,
          ready,
        })}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {placed > 0 && (
          <Button disabled={offline} onClick={() => setAsking('PREPARING')}>
            {t(MOVES.PREPARING.label)}
          </Button>
        )}
        {preparing > 0 && (
          <Button disabled={offline} onClick={() => setAsking('READY')}>
            {t(MOVES.READY.label)}
          </Button>
        )}
        <Button variant="ghost" aria-expanded={listShown} onClick={() => setListShown(!listShown)}>
          {listShown ? t('Hide prep list') : t('Show prep list')}
        </Button>
      </div>
      {failure && (
        <p role="alert" className="mt-2 text-caption font-semibold text-brand-700">
          {t(failure)}
        </p>
      )}
      {listShown && (
        <div className="mt-3">
          <StaffPrepList storeId={storeId} run={run} />
        </div>
      )}
      {asking && (
        <ConfirmSheet
          title={t(MOVES[asking].title)}
          text={t(MOVES[asking].text, { name: run.name })}
          confirmLabel={t(MOVES[asking].label)}
          tone="primary"
          cancelLabel={t('Not now')}
          busy={busy}
          onConfirm={() => void move(asking)}
          onCancel={() => setAsking(null)}
        />
      )}
    </Card>
  );
}
