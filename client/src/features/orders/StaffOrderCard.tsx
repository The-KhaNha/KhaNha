import { orderLineOptions } from '../menu/modifierRules';
import { memo, useState, type AnimationEvent } from 'react';
import { CircleAlert, CookingPot, MessageSquareText, UserRound } from 'lucide-react';
import { hasRefundablePayment, type CancelChoice, type RejectChoice } from './staffBoardRules';
import type { Order, OrderStatus } from '../../types/api';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Price } from '../../components/Price';
import { Skeleton } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { formatAgo } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { isLate, isTerminal, paysAtCounter, statusMeta } from './orderStatus';
import { orderNumberRef, pickupHeadline } from './pickupRules';
import { StaffAcceptCountdown } from './StaffAcceptCountdown';
import { StaffRejectSheet } from './StaffRejectSheet';

interface StaffOrderCardProps {
  order: Order;
  pending: boolean;
  /** The last action's failure as the server wrote it; shown through `t()`. */
  error?: string;
  /** `cancel` rides along with `CANCELLED`: the reason the store picked. */
  onChangeStatus: (order: Order, status: OrderStatus, cancel?: CancelChoice) => void;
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
  /** Opens the order's detail sheet (items, timeline, Call). */
  onOpen?: (order: Order) => void;
  /** The board cannot reach the server: actions wait, with the reason shown. */
  offline?: boolean;
  /** The board's clock (ms, moved once a minute), so "Late" and "ago" update without a timer per card. */
  now?: number;
  /** A pre-order before its cutoff (P7-B.5): no step forward (the batch starts it), only Cancel. */
  waiting?: boolean;
}

/**
 * Kitchen ticket. The status colour lives in the pill and the 4px left rail; the action button is
 * always paprika so staff can hit it without reading. The total + actions sit at the bottom of the
 * card (mt-auto) so buttons line up across a grid row whatever the ticket length.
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
}: StaffOrderCardProps) {
  const t = useT();
  const meta = statusMeta(order.status);
  const finished = isTerminal(order.status);
  const [cancelling, setCancelling] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const awaiting = order.status === 'AWAITING_ACCEPTANCE';
  // Capture "fresh" at mount so later re-renders (polls, the clock) don't restart the flash.
  const [entering, setEntering] = useState(fresh);
  const nextStatus = meta.next;
  const verifying = onVerify !== undefined && order.status === 'READY';
  const Head = onOpen ? 'button' : 'div';
  const late = isLate(order);
  const batch = order.prep?.batch;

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
        'relative flex min-w-0 flex-col overflow-hidden rounded-card border bg-surface p-4 pl-5 shadow-card transition-opacity duration-200',
        finished && !nextStatus ? 'border-line/50 opacity-60' : 'border-line/70',
        order.status === 'READY' && 'ring-2 ring-success-500/40',
        leaving ? 'animate-card-leave' : entering && 'ring-flash',
        // A card off screen skips style, layout and paint: a board of hundreds of orders scrolled and polled at 4x
        // CPU dropped frames (/break, P3 close). Its ring and shadow are its own, so the containment clips nothing.
        '[content-visibility:auto]',
      )}
      style={{ containIntrinsicSize: `auto ${8 + order.items.length * 1.5}rem` }}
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
        {/* The ticket's head opens the detail sheet: one big target, the action buttons below stay separate. */}
        {/* The status sits top-right beside the token; it drops under it only when the token block would drop below
            10rem (200% text), so the head never squeezes its own label. */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <Head
            {...(onOpen
              ? {
                  type: 'button' as const,
                  onClick: () => onOpen(order),
                  'aria-label': t('Open order {token}', { token: pickupHeadline(order) }),
                }
              : {})}
            className={cn(
              'min-w-0 flex-1 basis-40 text-left',
              onOpen &&
                'min-h-11 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
            )}
          >
            <span className="block text-3xl font-extrabold leading-none tabular-nums tracking-tight wrap-anywhere">
              {pickupHeadline(order)}
            </span>
            <span className="mt-1 block text-caption text-muted">
              {orderNumberRef(order, t) && `${orderNumberRef(order, t)} · `}
              <TimeText iso={order.createdAt} withDay />
              {!finished &&
                now !== undefined &&
                ` · ${formatAgo(Date.parse(order.createdAt), now, t)}`}
            </span>
          </Head>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <StatusBadge status={order.status} />
            {late && (
              <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-2xs font-bold uppercase tracking-wide text-brand-700">
                {t('Late')}
              </span>
            )}
          </div>
        </div>

        {batch && (
          <p
            className={cn(
              'mt-2 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm',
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

        <p className="mt-2 flex items-start gap-1.5 text-sm font-semibold text-ink">
          <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
          {/* <bdi>: a direction override typed into the name or note (U+202E) stays inside it instead of reversing the
              phone or the rest of the line. */}
          <span className="min-w-0 wrap-anywhere">
            <bdi>{order.customerName}</bdi>
          </span>
        </p>

        <ul className="mt-2 space-y-1 text-body">
          {order.items.map((item) => (
            <li key={item.id} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 wrap-anywhere">
                <span className="font-bold tabular-nums">{item.quantity} ×</span> {item.name}
                {/* The kitchen makes the line from this: full size and weight, never a muted footnote. */}
                {orderLineOptions(item) && (
                  <span className="block font-semibold">{orderLineOptions(item)}</span>
                )}
                {item.note && (
                  <span className="block text-gold-700">
                    <bdi>{item.note}</bdi>
                  </span>
                )}
              </span>
              <Price value={item.lineTotal} className="shrink-0 text-muted" />
            </li>
          ))}
        </ul>

        {order.note && (
          <div className="mt-2 flex items-start gap-2 rounded-xl bg-gold-50 px-3 py-2 text-sm text-gold-700">
            <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p className="min-w-0 wrap-anywhere">
              <span className="font-bold">{t('Note:')}</span> <bdi>{order.note}</bdi>
            </p>
          </div>
        )}

        {awaiting && <StaffAcceptCountdown deadline={order.acceptanceDeadline} />}

        <div className="mt-auto">
          <div className="mt-3 flex items-baseline justify-between border-t border-line/70 pt-3">
            <span className="text-sm font-semibold text-muted">
              {paysAtCounter(order) ? t('To collect') : t('Total')}
            </span>
            <Price value={order.total} className="text-base font-extrabold" />
          </div>

          {error && (
            <p
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-xl bg-brand-50 px-3 py-2 text-caption font-semibold text-brand-700 animate-fade-in"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 wrap-anywhere">{t(error)}</span>
            </p>
          )}

          {awaiting && onReject && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                data-testid="journey-advance-order"
                fullWidth
                className="flex-1 basis-32"
                loading={pending}
                disabled={offline}
                onClick={() => onChangeStatus(order, 'PLACED')}
              >
                {t('Accept')}
              </Button>
              <Button
                data-testid="journey-reject-order"
                variant="ghost-danger"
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

          {cancelling && (
            <StaffRejectSheet
              order={order}
              title={t('Cancel this order?')}
              confirmLabel={
                hasRefundablePayment(order) ? t('Cancel and refund') : t('Cancel order')
              }
              soldOutOption={false}
              busy={pending}
              onCancel={() => setCancelling(false)}
              onConfirm={({ reason, note }) => {
                onChangeStatus(order, 'CANCELLED', { reason, note });
                setCancelling(false);
              }}
            />
          )}

          {nextStatus && meta.actionLabel && (
            <div className="mt-3 space-y-2">
              {/* One row: the step forward fills it and Cancel sits beside it, so a lane shows more tickets. */}
              <div className="flex flex-wrap gap-2">
                {!waiting && (
                  <Button
                    data-testid="journey-advance-order"
                    fullWidth
                    className="flex-1 basis-32"
                    loading={pending}
                    disabled={offline}
                    onClick={() =>
                      verifying ? onVerify(order) : onChangeStatus(order, nextStatus)
                    }
                  >
                    {verifying ? t('Hand over') : t(meta.actionLabel)}
                  </Button>
                )}
                {meta.canCancel && (
                  <Button
                    variant="ghost-danger"
                    onClick={() => setCancelling(true)}
                    disabled={pending || offline}
                  >
                    {t('Cancel order')}
                  </Button>
                )}
              </div>

              {offline && (
                <p className="text-center text-caption font-semibold text-muted">
                  {t('Offline: reconnect to update this order.')}
                </p>
              )}
            </div>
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
    <Card className="relative overflow-hidden pl-5">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-surface-2" />
      <div className="flex items-start justify-between">
        <div>
          <Skeleton className="h-8 w-20" />
          <Skeleton className="mt-1 h-3 w-28" />
        </div>
        <Skeleton className="h-7 w-24" round />
      </div>
      <Skeleton className="mt-2 h-4 w-32" />
      <div className="mt-2 space-y-1">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
      </div>
      <div className="mt-3 flex justify-between border-t border-line/70 pt-3">
        <Skeleton className="h-4 w-10" />
        <Skeleton className="h-6 w-16" />
      </div>
      <Skeleton className="mt-3 h-11 w-full rounded-control" />
    </Card>
  );
}
