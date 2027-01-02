import { useEffect, useRef, useState } from 'react';
import { CircleAlert, MessageSquareText, Phone, UserRound, X } from 'lucide-react';
import {
  hasRefundablePayment,
  orderAge,
  type CancelChoice,
  type RejectChoice,
} from './staffBoardRules';
import type { Order, OrderStatus } from '../../types/api';
import { Button, buttonClasses } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { IconButton } from '../../components/IconButton';
import { Price } from '../../components/Price';
import { Sheet } from '../../components/Sheet';
import { Skeleton } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { TimeText } from '../../components/TimeText';
import { errorText } from '../../lib/errorText';
import { tr, useT } from '../../lib/i18n';
import { revealCustomerPhone } from '../../services/orders';
import { OrderTimeline } from './OrderTimeline';
import { paysAtCounter, statusMeta, timelineEntries } from './orderStatus';
import { OrderLine } from './OrderLine';
import { describeRefund, orderNumberRef, pickupHeadline } from './pickupRules';
import { StaffAcceptCountdown } from './StaffAcceptCountdown';
import { StaffRejectSheet } from './StaffRejectSheet';
import { useStoreOrder } from './useOrder';

interface OrderDetailSheetProps {
  storeId: string;
  /** The board's live copy of the order: it moves when an action here succeeds. */
  order: Order;
  pending: boolean;
  /** The last action's failure, from the board, untranslated: this draws it with `t()`. */
  error?: string;
  offline: boolean;
  /** `cancel` rides along with `CANCELLED`: the reason the store picked. */
  onChangeStatus: (order: Order, status: OrderStatus, cancel?: CancelChoice) => void;
  /** Turns an order that waits for the store down; Accept is `onChangeStatus(order, 'PLACED')`. */
  onReject?: (order: Order, choice: RejectChoice) => void;
  /** Whether the caller may mark items sold out (stock.update); the reject sheet offers it only then. */
  canEditStock?: boolean;
  /** Where the pickup code is checked: Hand over opens that check (and this sheet gives way to it). */
  onVerify?: (order: Order) => void;
  onClose: () => void;
  /** The board's clock (ms), for "ago". */
  now?: number;
  /** A pre-order before its cutoff (P7-B.5): no step forward (the batch starts it), only Cancel. */
  waiting?: boolean;
}

type Reveal =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'done'; phone: string | null }
  /** The message as it came (`errorText`): translated where it is drawn, so a switch reaches it. */
  | { state: 'error'; message: string };

/**
 * One order in full, large enough to read across a counter: items with photos, options, note, history, the
 * customer's name with Call, and the moves its state allows, pinned to the foot so a long order never hides them.
 * Mount it while open; the number is asked for once per opening and only when Call is tapped.
 */
export function OrderDetailSheet({
  storeId,
  order,
  pending,
  error,
  offline,
  onChangeStatus,
  onReject,
  canEditStock = false,
  onVerify,
  onClose,
  now,
  waiting = false,
}: OrderDetailSheetProps) {
  const t = useT();
  const meta = statusMeta(order.status);
  const { detail, isLoading, error: timelineError, retry } = useStoreOrder(storeId, order.id);
  const [cancelling, setCancelling] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reveal, setReveal] = useState<Reveal>({ state: 'idle' });
  // A ref, not the state: two taps in one frame both see "idle" in a render's closure.
  const asked = useRef(false);

  // The order moved (here or elsewhere): the timeline has a new line.
  const lastSeen = useRef(order.updatedAt);
  useEffect(() => {
    if (lastSeen.current === order.updatedAt) return;
    lastSeen.current = order.updatedAt;
    retry();
  }, [order.updatedAt, retry]);

  async function call() {
    if (asked.current) return;
    asked.current = true;
    setReveal({ state: 'loading' });
    try {
      setReveal({ state: 'done', phone: await revealCustomerPhone(storeId, order.id) });
    } catch (err) {
      // A failed request wrote nothing: Call may try again.
      asked.current = false;
      setReveal({
        state: 'error',
        message: errorText(err, tr('Something went wrong.')),
      });
    }
  }

  const next = waiting ? null : meta.next;
  const awaiting = order.status === 'AWAITING_ACCEPTANCE';
  const photos = order.items.some((item) => item.imageUrl);
  const ago = orderAge(order, now, t);
  const verifying = onVerify !== undefined && order.status === 'READY';
  // A finished order has nothing to do: no empty bar at the foot.
  const actions =
    Boolean(error) ||
    (awaiting && onReject !== undefined) ||
    Boolean(next && meta.actionLabel) ||
    meta.canCancel;

  return (
    <Sheet
      labelledBy="order-detail-title"
      onClose={onClose}
      width="wide"
      className="max-h-[90dvh] overflow-y-auto"
    >
      {/* wrap: at large text the pill and Close take their own line instead of squeezing the token to a letter wide. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_8rem]">
          <h2
            id="order-detail-title"
            className="text-display font-extrabold leading-none tabular-nums tracking-tight wrap-anywhere"
          >
            {pickupHeadline(order)}
          </h2>
          <p className="mt-1.5 text-body text-muted">
            {orderNumberRef(order, t) && `${orderNumberRef(order, t)} · `}
            <TimeText iso={order.createdAt} withDay />
            {ago && ` · ${ago}`}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          <StatusBadge status={order.status} size="md" />
          <IconButton
            label={t('Close')}
            data-autofocus
            icon={<X className="h-5 w-5" aria-hidden />}
            onClick={onClose}
          />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 items-start gap-1.5 text-lead font-bold">
          <UserRound className="mt-1 h-5 w-5 shrink-0 text-muted" aria-hidden />
          <span className="min-w-0 wrap-anywhere">
            <bdi>{order.customerName}</bdi>
          </span>
        </p>
        {!order.hasPhone || (reveal.state === 'done' && !reveal.phone) ? (
          <p className="text-caption text-muted">{t('No number left')}</p>
        ) : reveal.state === 'done' && reveal.phone ? (
          <a
            href={`tel:${reveal.phone.replace(/[^\d+]/g, '')}`}
            className={buttonClasses({ variant: 'secondary' })}
          >
            <Phone className="h-4 w-4" aria-hidden />
            <span className="tabular-nums">{reveal.phone}</span>
          </a>
        ) : (
          <Button
            variant="secondary"
            loading={reveal.state === 'loading'}
            disabled={offline}
            onClick={() => void call()}
            iconLeft={<Phone className="h-4 w-4" aria-hidden />}
          >
            {t('Call')}
          </Button>
        )}
      </div>
      {reveal.state === 'error' && (
        <p role="alert" className="mt-2 text-caption font-semibold text-brand-700">
          {t(reveal.message)}
        </p>
      )}

      <ul className="mt-4 space-y-3">
        {order.items.map((item) => (
          <OrderLine key={item.id} item={item} size="sheet" photo={photos} price />
        ))}
      </ul>
      {order.note && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-gold-50 px-3.5 py-2.5 text-lead text-gold-700">
          <MessageSquareText className="mt-1 h-5 w-5 shrink-0" aria-hidden />
          <p className="min-w-0 wrap-anywhere">
            <span className="font-bold">{t('Note:')}</span> <bdi>{order.note}</bdi>
          </p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-line/70 pt-3">
        <span className="text-lead font-semibold text-muted">
          {paysAtCounter(order) ? t('To collect') : t('Total')}
        </span>
        <Price value={order.total} className="text-title font-extrabold" />
      </div>

      {awaiting && <StaffAcceptCountdown deadline={order.acceptanceDeadline} />}
      {order.status === 'REJECTED' && order.refunds.length > 0 && (
        <ul className="mt-3 space-y-1 text-body font-semibold">
          {order.refunds.map((refund, index) => (
            <li key={index}>{describeRefund(refund, t)}</li>
          ))}
        </ul>
      )}

      <h3 className="eyebrow mt-5 text-muted">{t('History')}</h3>
      <div className="mt-3">
        {isLoading ? (
          <div aria-busy aria-label={t('Loading history')} className="space-y-2.5">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-4/5" />
          </div>
        ) : (
          <>
            {detail && <OrderTimeline entries={timelineEntries(detail)} audience="staff" />}
            {(timelineError || !detail) && (
              <ErrorState
                compact
                title={t("History didn't load")}
                message={timelineError?.message}
                unreachable={timelineError?.isUnreachable}
                onRetry={retry}
              />
            )}
          </>
        )}
      </div>

      {/* Pinned to the foot: the actions stay in reach however long the order is. The sheet's own bottom padding is
          only the home indicator's inset, so this brings its own. */}
      {actions && (
        <div className="sticky bottom-0 -mx-5 mt-4 border-t border-line/70 bg-surface px-5 py-3">
          {error && (
            <p
              role="alert"
              className="mb-2 flex items-start gap-2 rounded-xl bg-brand-50 px-3 py-2 text-caption font-semibold text-brand-700"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 wrap-anywhere">{t(error)}</span>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {awaiting && onReject && (
              <>
                <Button
                  size="lg"
                  wrap
                  className="min-w-0 flex-1 basis-40"
                  loading={pending}
                  disabled={offline}
                  onClick={() => onChangeStatus(order, 'PLACED')}
                >
                  {t('Accept')}
                </Button>
                <Button
                  size="lg"
                  wrap
                  variant="ghost-danger"
                  className="min-w-0 flex-auto"
                  disabled={pending || offline}
                  onClick={() => setRejecting(true)}
                >
                  {t('Reject')}
                </Button>
              </>
            )}
            {next && meta.actionLabel && (
              <Button
                size="lg"
                wrap
                className="min-w-0 flex-1 basis-40"
                loading={pending}
                disabled={offline}
                onClick={() => {
                  if (verifying) {
                    onClose();
                    onVerify(order);
                  } else onChangeStatus(order, next);
                }}
              >
                {verifying ? t('Hand over') : t(meta.actionLabel)}
              </Button>
            )}
            {meta.canCancel && (
              <Button
                size="lg"
                wrap
                variant="ghost-danger"
                className="min-w-0 flex-auto"
                disabled={pending || offline}
                onClick={() => setCancelling(true)}
              >
                {t('Cancel order')}
              </Button>
            )}
          </div>
          {offline && (meta.next || awaiting) && (
            <p className="mt-2 text-center text-caption font-semibold text-muted">
              {t('Offline: reconnect to update this order.')}
            </p>
          )}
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
          confirmLabel={hasRefundablePayment(order) ? t('Cancel and refund') : t('Cancel order')}
          soldOutOption={false}
          busy={pending}
          onCancel={() => setCancelling(false)}
          onConfirm={({ reason, note }) => {
            onChangeStatus(order, 'CANCELLED', { reason, note });
            setCancelling(false);
          }}
        />
      )}
    </Sheet>
  );
}
