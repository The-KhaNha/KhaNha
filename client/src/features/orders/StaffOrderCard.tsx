import { memo, useState, type AnimationEvent } from 'react';
import { CircleAlert, CookingPot, MessageSquareText } from 'lucide-react';
import { TILE_LINES, tileLines, type RejectChoice } from './staffBoardRules';
import type { Order, OrderStatus } from '../../types/api';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Price } from '../../components/Price';
import { Skeleton } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { cn } from '../../lib/cn';
import { formatAgo } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { isLate, isTerminal, paysAtCounter, statusMeta, tileActionLabel } from './orderStatus';
import { OrderLine } from './OrderLine';
import { pickupHeadline } from './pickupRules';
import { StaffAcceptCountdown } from './StaffAcceptCountdown';
import { StaffRejectSheet } from './StaffRejectSheet';

interface StaffOrderCardProps {
  order: Order;
  pending: boolean;
  /** The last action's failure as the server wrote it; shown through `t()`. */
  error?: string;
  /** The tile's one step forward; cancelling lives in the opened order. */
  onChangeStatus: (order: Order, status: OrderStatus) => void;
  /** Turns an order that waits for the store down, with the reason picked in the sheet; Accept is `onChangeStatus(order, 'PLACED')`. */
  onReject?: (order: Order, choice: RejectChoice) => void;
  /** Whether the caller may mark items sold out (stock.update); the reject sheet offers it only then. */
  canEditStock?: boolean;
  /** Set where the pickup code is checked (flag `pickup_qr`): a READY order's hand-over opens the check instead. */
  onVerify?: (order: Order) => void;
  /** True when this order arrived after the first fetch: plays the arrival flash once. */
  fresh?: boolean;
  /** True while the card fades out because it no longer matches the active filter. */
  leaving?: boolean;
  /** Opens the order's detail sheet (items, timeline, Call, Cancel). */
  onOpen?: (order: Order) => void;
  /** The board cannot reach the server: actions wait (the board's banner says why). */
  offline?: boolean;
  /** The board's clock (ms, moved once a minute), so "Late" and "ago" update without a timer per card. */
  now?: number;
  /** A pre-order before its cutoff (P7-B.5): no step forward (the batch starts it). */
  waiting?: boolean;
  /** The status pill; a lane's heading already says it, so lanes leave it off. */
  showStatus?: boolean;
}

/**
 * Kitchen tile: token, who, and what to make in large type, about four to the space of a full ticket. The status colour
 * lives in the 4px left rail (and the pill on the phone list); the step forward is always paprika so staff can hit it
 * without reading. Prices, the order number and Cancel are in the opened order.
 */
function OrderCard({
  order,
  pending,
  error,
  onChangeStatus,
  onReject,
  canEditStock = false,
  onVerify,
  fresh = false,
  leaving = false,
  onOpen,
  offline = false,
  now,
  waiting = false,
  showStatus = true,
}: StaffOrderCardProps) {
  const t = useT();
  const meta = statusMeta(order.status);
  const finished = isTerminal(order.status);
  const [rejecting, setRejecting] = useState(false);
  const awaiting = order.status === 'AWAITING_ACCEPTANCE';
  // Capture "fresh" at mount so later re-renders (polls, the clock) don't restart the flash.
  const [entering, setEntering] = useState(fresh);
  const nextStatus = meta.next;
  const verifying = onVerify !== undefined && order.status === 'READY';
  const late = isLate(order);
  const batch = order.prep?.batch;
  const age =
    !finished && now !== undefined ? formatAgo(Date.parse(order.createdAt), now, t) : null;
  const { shown, hidden, hiddenHasNote } = tileLines(order);
  const actionLabel = tileActionLabel(order.status);

  function handleAnimationEnd(event: AnimationEvent<HTMLElement>) {
    if (event.target === event.currentTarget && event.animationName === 'ring-flash')
      setEntering(false);
  }

  return (
    <article
      data-testid="journey-board-order"
      data-order-id={order.id}
      data-status={order.status}
      onAnimationEnd={handleAnimationEnd}
      className={cn(
        'relative flex h-full min-w-0 flex-col overflow-hidden rounded-card border bg-surface p-2 pl-3 shadow-card transition-opacity duration-200',
        finished && !nextStatus ? 'border-line/50 opacity-60' : 'border-line/70',
        order.status === 'READY' && 'ring-2 ring-success-500/40',
        leaving ? 'animate-card-leave' : entering && 'ring-flash',
        // A card off screen skips style, layout and paint: a board of hundreds of orders scrolled and polled at 4x
        // CPU dropped frames (/break, P3 close). Its ring and shadow are its own, so the containment clips nothing.
        '[content-visibility:auto]',
      )}
      style={{
        containIntrinsicSize: `auto ${12 + Math.min(order.items.length, TILE_LINES) * 3}rem`,
      }}
    >
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-0 left-0 w-1 transition-colors duration-200',
          meta.railClass,
        )}
      />

      <div
        className={cn('flex min-w-0 flex-1 flex-col', entering && !leaving && 'animate-fade-up')}
      >
        {/* Everything above the button opens the order: one big target laid over the text, which stays readable to a
            screen reader as it would not inside a named button. */}
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="min-w-0 text-number font-extrabold leading-none tabular-nums tracking-tight wrap-anywhere">
              {pickupHeadline(order)}
            </span>
            {(late || age) && (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-caption font-bold',
                  late ? 'bg-brand-50 text-brand-700' : 'text-muted',
                )}
              >
                {late ? (age ? t('Late · {age}', { age }) : t('Late')) : age}
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {/* <bdi>: a direction override typed into the name or note (U+202E) stays inside it instead of reversing
                the rest of the line. */}
            <p className="min-w-0 flex-1 basis-20 truncate text-body font-semibold">
              <bdi>{order.customerName}</bdi>
            </p>
            {showStatus && <StatusBadge status={order.status} />}
          </div>

          {batch && (
            <p
              className={cn(
                'mt-1 flex items-start gap-1 rounded-control border px-2 py-1 text-caption',
                batch.kind === 'ITEM'
                  ? 'border-transparent bg-success-50 font-bold text-success-700'
                  : 'border-line font-semibold text-muted',
              )}
            >
              <CookingPot className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 wrap-anywhere">
                {t('Cook together · {label} × {quantity}', {
                  label: batch.label,
                  quantity: batch.quantity,
                })}
              </span>
            </p>
          )}

          <ul className="mt-2 space-y-1">
            {shown.map((item) => (
              <OrderLine key={item.id} item={item} size="tile" />
            ))}
          </ul>
          {hidden > 0 && (
            <p
              className={cn(
                'mt-1 flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-body font-bold',
                hiddenHasNote ? 'bg-gold-50 text-gold-700' : 'bg-surface-2',
              )}
            >
              {hiddenHasNote && <MessageSquareText className="h-4 w-4 shrink-0" aria-hidden />}
              {t('+{n} more', { n: hidden })}
            </p>
          )}

          {order.note && (
            <div className="mt-1 rounded-control bg-gold-50 px-2 py-1 text-body text-gold-700">
              <p className="line-clamp-2 wrap-anywhere">
                <span className="font-bold">{t('Note:')}</span> <bdi>{order.note}</bdi>
              </p>
            </div>
          )}

          {paysAtCounter(order) && (
            <p className="mt-1 flex flex-wrap items-baseline justify-between gap-1 text-caption font-semibold">
              <span className="text-muted">{t('To collect')}</span>
              <Price value={order.total} className="text-body font-extrabold" />
            </p>
          )}

          {onOpen && (
            <button
              type="button"
              onClick={() => onOpen(order)}
              aria-label={t('Open order {token}', { token: pickupHeadline(order) })}
              className="absolute inset-0 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            />
          )}
        </div>

        {awaiting && <StaffAcceptCountdown deadline={order.acceptanceDeadline} />}

        <div className="mt-auto">
          {error && (
            <p
              role="alert"
              className="mt-2 flex items-start gap-1 rounded-control bg-brand-50 px-2 py-1 text-caption font-semibold text-brand-700 animate-fade-in"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 wrap-anywhere">{t(error)}</span>
            </p>
          )}

          {awaiting && onReject && (
            <div className="mt-2 flex flex-wrap gap-1">
              <Button
                data-testid="journey-advance-order"
                fullWidth
                className="flex-1 basis-24"
                loading={pending}
                disabled={offline}
                onClick={() => onChangeStatus(order, 'PLACED')}
              >
                {t('Accept')}
              </Button>
              <Button
                data-testid="journey-reject-order"
                variant="ghost-danger"
                className="flex-auto"
                disabled={pending || offline}
                onClick={() => setRejecting(true)}
              >
                {t('Reject')}
              </Button>
            </div>
          )}
          {rejecting && onReject && (
            <StaffRejectSheet
              order={order}
              title={t('Reject this order?')}
              confirmLabel={t('Reject and refund')}
              soldOutOption
              busy={pending}
              canEditStock={canEditStock}
              onCancel={() => setRejecting(false)}
              onConfirm={(choice) => {
                onReject(order, choice);
                setRejecting(false);
              }}
            />
          )}

          {nextStatus && actionLabel && !waiting && (
            <Button
              data-testid="journey-advance-order"
              fullWidth
              className="mt-2"
              loading={pending}
              disabled={offline}
              onClick={() => (verifying ? onVerify(order) : onChangeStatus(order, nextStatus))}
            >
              {t(actionLabel)}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Re-renders only when what it shows changed: a poll that finds any change parses the whole list into new objects,
 * and a board scrolled through keeps hundreds of cards mounted (LazyGroup), so re-rendering them all on every poll
 * cost 160-245 ms long tasks on a cheap phone (/break re-run, P3 close). `updatedAt` moves with every change to the
 * order itself; its batch also changes when a neighbour comes or goes, so that is compared on its own.
 */
export const StaffOrderCard = memo(
  OrderCard,
  (a, b) =>
    a.order.id === b.order.id &&
    a.order.status === b.order.status &&
    a.order.updatedAt === b.order.updatedAt &&
    a.order.estimatedReadyAt === b.order.estimatedReadyAt &&
    a.order.slaBreachedAt === b.order.slaBreachedAt &&
    a.order.acceptanceDeadline === b.order.acceptanceDeadline &&
    a.order.prep?.batch?.kind === b.order.prep?.batch?.kind &&
    a.order.prep?.batch?.label === b.order.prep?.batch?.label &&
    a.order.prep?.batch?.quantity === b.order.prep?.batch?.quantity &&
    a.pending === b.pending &&
    a.error === b.error &&
    a.fresh === b.fresh &&
    a.leaving === b.leaving &&
    a.waiting === b.waiting &&
    a.showStatus === b.showStatus &&
    a.offline === b.offline &&
    a.now === b.now &&
    a.onOpen === b.onOpen &&
    a.onChangeStatus === b.onChangeStatus &&
    a.onReject === b.onReject &&
    a.canEditStock === b.canEditStock &&
    a.onVerify === b.onVerify,
);

export function StaffOrderCardSkeleton() {
  return (
    <Card padding="none" className="relative overflow-hidden p-2 pl-3">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-surface-2" />
      <Skeleton className="h-8 w-20" />
      <Skeleton className="mt-1 h-4 w-24" />
      <Skeleton className="mt-2 h-6 w-full" />
      <Skeleton className="mt-1 h-6 w-4/5" />
      <Skeleton className="mt-2 h-11 w-full rounded-control" />
    </Card>
  );
}
