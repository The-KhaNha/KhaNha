import { useEffect, useRef, useState } from 'react';
import { CircleAlert, MessageSquareText, Phone, UserRound, X } from 'lucide-react';
import { hasRefundablePayment, type CancelChoice, type RejectChoice } from './staffBoardRules';
import type { Order, OrderStatus } from '../../types/api';
import { Button, buttonClasses } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { IconButton } from '../../components/IconButton';
import { Price } from '../../components/Price';
import { Sheet } from '../../components/Sheet';
import { Skeleton } from '../../components/Skeleton';
import { StatusBadge } from '../../components/StatusBadge';
import { errorText } from '../../lib/errorText';
import { tr, useT } from '../../lib/i18n';
import { revealCustomerPhone } from '../../services/orders';
import { orderLineOptions } from '../menu/modifierRules';
import { OrderTimeline } from './OrderTimeline';
import { statusMeta, timelineEntries } from './orderStatus';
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
}

type Reveal =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'done'; phone: string | null }
  /** The message as it came (`errorText`): translated where it is drawn, so a switch reaches it. */
  | { state: 'error'; message: string };

/**
 * One ticket in full: items, options, note, history, the customer's name with Call, and the moves its state allows.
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

  const next = meta.next;
  const verifying = onVerify !== undefined && order.status === 'READY';

  return (
    <Sheet
      labelledBy="order-detail-title"
      onClose={onClose}
      className="max-h-[90dvh] overflow-y-auto md:max-w-[480px]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="order-detail-title"
            className="text-number font-extrabold leading-none tabular-nums tracking-tight"
          >
            {pickupHeadline(order)}
          </h2>
          <p className="mt-1.5 text-caption text-muted">{orderNumberRef(order, t)}</p>
        </div>
        <div className="flex items-center gap-1">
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
        <p className="flex min-w-0 items-start gap-1.5 text-body font-semibold">
          <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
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

      <ul className="mt-4 space-y-1.5 text-body">
        {order.items.map((item) => (
          <li key={item.id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 wrap-anywhere">
              <span className="font-bold tabular-nums">{item.quantity} ×</span> {item.name}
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
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-gold-50 px-3.5 py-2.5 text-sm text-gold-700">
          <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 wrap-anywhere">
            <span className="font-bold">{t('Note:')}</span> <bdi>{order.note}</bdi>
          </p>
        </div>
      )}
      <div className="mt-3 flex items-baseline justify-between border-t border-line/70 pt-3">
        <span className="text-sm font-semibold text-muted">{t('Total')}</span>
        <Price value={order.total} className="text-lg font-extrabold" />
      </div>

      {order.status === 'AWAITING_ACCEPTANCE' && (
        <StaffAcceptCountdown deadline={order.acceptanceDeadline} />
      )}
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

      {error && (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl bg-brand-50 px-3 py-2 text-caption font-semibold text-brand-700"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 wrap-anywhere">{t(error)}</span>
        </p>
      )}

      {order.status === 'AWAITING_ACCEPTANCE' && onReject && (
        <div className="mt-5 space-y-2 pb-2">
          <Button
            size="lg"
            fullWidth
            loading={pending}
            disabled={offline}
            onClick={() => onChangeStatus(order, 'PLACED')}
          >
            {t('Accept')}
          </Button>
          <Button
            variant="ghost-danger"
            fullWidth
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
      {next && meta.actionLabel && (
        <div className="mt-5 space-y-2 pb-2">
          <Button
            size="lg"
            fullWidth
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
          {meta.canCancel && (
            <Button
              variant="ghost-danger"
              fullWidth
              disabled={pending || offline}
              onClick={() => setCancelling(true)}
            >
              {t('Cancel order')}
            </Button>
          )}
          {offline && (
            <p className="text-center text-caption font-semibold text-muted">
              {t('Offline: reconnect to update this order.')}
            </p>
          )}
        </div>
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
