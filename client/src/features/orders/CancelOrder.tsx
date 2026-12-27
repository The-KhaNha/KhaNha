import { useState } from 'react';
import type { Order, OrderCancel } from '../../types/api';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { TimeText } from '../../components/TimeText';
import { errorText } from '../../lib/errorText';
import { dropPersisted } from '../../lib/useResource';
import { cancelOrder } from '../../services/orders';
import { isTerminal } from './orderStatus';
import { offersLateCancel, refundLine } from './pickupRules';

interface CancelOrderProps {
  order: Order & { cancel?: OrderCancel | null };
  onCancelled: (order: Order) => void;
  /** Read the order again: the refusal means it moved on. */
  onRefused: () => void;
}

/**
 * "Cancel order" while the server says the customer may (`order.cancel`, judged on every read): never by this phone's
 * clock, which may be wrong. A poll that ends the offer leaves an open question, or a refusal's reason, on screen.
 */
export function CancelOrder({ order, onCancelled, onRefused }: CancelOrderProps) {
  // The offer as the sheet showed it when it opened: what it says and what it sends, whatever a poll brings meanwhile
  // (/break, 23 December 2026: a poll that lowered the refund changed both, so the server's CANCEL_TERMS_CHANGED never
  // saw the percent the person agreed to).
  const [shown, setShown] = useState<OrderCancel | null>(null);
  const asking = shown !== null;
  const setAsking = (open: boolean) => setShown(open ? (order.cancel ?? null) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      // The refund they were shown: the server refuses (and the reload shows the new one) if it would now give less.
      const cancelled = await cancelOrder(order.id, shown?.refundPercent);
      onCancelled(cancelled);
    } catch (err) {
      // A cancel whose answer was lost may have landed; asking again is safe (a repeat is a 200).
      setError(errorText(err));
      onRefused();
    } finally {
      // Its items are back in stock (also when only the answer was lost): a saved menu may still show them sold out.
      dropPersisted(`menu:${order.store.slug}`);
      dropPersisted(`menu:${order.store.id}`);
      setBusy(false);
      setAsking(false);
    }
  }

  // Over (this cancel landed though its answer was lost, or the café cancelled first): nothing left to ask or explain.
  if (isTerminal(order.status)) return null;
  if (!order.cancel && !asking && !error)
    // A pre-order is free to cancel only until its cutoff (P7-B PR 14b): after it, say why the button is gone.
    // Paid and not over: before payment there is nothing to cancel yet. A ready one is never cancelled, even with a
    // moved pickup's later deadline, so its reason is that it is made, not a cutoff.
    return order.preorder && order.status === 'READY' ? (
      <p className="text-center text-caption text-muted">
        This pre-order is ready and can no longer be cancelled. Collect it at its pickup time.
      </p>
    ) : order.preorder && ['PLACED', 'PREPARING'].includes(order.status) ? (
      <p className="text-center text-caption text-muted">
        This pre-order can no longer be cancelled: free cancelling ended at its cutoff, and the café
        is making it for your pickup.
      </p>
    ) : null;
  // Only a café's custom policy still allows it once started.
  const started = order.status === 'PREPARING';
  // Before the tap, so the sheet below is not the first they hear of a fee. Whole refund or part, the server's number.
  const free = (order.cancel?.refundPercent ?? 100) >= 100;
  // The café missed its promise: a full refund whatever the policy says, so the offer is a notice, not a fee line.
  const late = offersLateCancel(order);
  const refundOf = (offer: OrderCancel | null | undefined) =>
    offer && offer.refundPaise !== undefined ? refundLine(offer.refundPaise) : null;
  const refund = refundOf(order.cancel);
  const shownRefund = refundOf(shown);
  // A poll while the sheet is open lowered the refund or ended the offer: say so and ask again, never a quiet change.
  const worse =
    shown !== null && (!order.cancel || order.cancel.refundPercent < shown.refundPercent);
  return (
    <div className="text-center">
      {error && (
        <p role="alert" className="mb-2 wrap-anywhere text-sm font-semibold text-brand-700">
          {error}
        </p>
      )}
      {order.cancel && late && (
        <div
          role="status"
          className="rounded-2xl bg-gold-50 px-4 py-3 text-left text-gold-700 animate-fade-in"
        >
          <p className="text-body font-bold">Your order is running late.</p>
          <p className="mt-0.5 text-caption">
            The café missed the time it promised. You can wait, or cancel and get everything back.
          </p>
          <Button
            data-testid="journey-cancel-order"
            variant="secondary"
            fullWidth
            className="mt-3"
            onClick={() => setAsking(true)}
          >
            Cancel for a full refund
          </Button>
        </div>
      )}
      {order.cancel && !late && (
        <>
          <Button
            data-testid="journey-cancel-order"
            variant="secondary"
            fullWidth
            onClick={() => setAsking(true)}
          >
            Cancel order
          </Button>
          <p className="mt-2 text-caption text-muted">
            {order.cancel.until ? (
              <>
                {free ? 'Free until' : 'Until'}{' '}
                {/* A pre-order's cutoff can be days away: the time alone would read as today. */}
                <TimeText iso={order.cancel.until} withDay={order.preorder !== null} />
                {/* A pre-order is not started before its cutoff, which is this time. */}
                {started || order.preorder ? '.' : ', unless the café starts it first.'}
              </>
            ) : started ? (
              free ? (
                'You can still cancel for free.'
              ) : (
                'You can still cancel.'
              )
            ) : free ? (
              'Free until the café starts it.'
            ) : (
              'You can cancel until the café starts it.'
            )}
          </p>
          {refund && <p className="mt-1 text-sm font-semibold text-ink">{refund}</p>}
        </>
      )}
      {asking && worse && !busy && !order.cancel && (
        <ConfirmSheet
          title="This order can't be cancelled now"
          text="Its cancellation window ended while you were deciding."
          confirmLabel="OK"
          onConfirm={() => setAsking(false)}
          onCancel={() => setAsking(false)}
        />
      )}
      {asking && worse && !busy && order.cancel && (
        <ConfirmSheet
          title="The refund has changed"
          text={`It changed while you were deciding. ${refund ?? 'Nothing comes back'} now.`}
          confirmLabel="See the new terms"
          // A fresh look at the new offer: cancelling still needs its own tap.
          onConfirm={() => setAsking(true)}
          onCancel={() => setAsking(false)}
        />
      )}
      {/* A cancel in flight keeps its locked question: closing it would not stop the request (review of PR 348). */}
      {asking && (!worse || busy) && (
        <ConfirmSheet
          title="Cancel this order?"
          text={
            shownRefund
              ? `${order.store.name} won't make it. ${shownRefund}.`
              : `${order.store.name} won't make it, and there's nothing to pay.`
          }
          confirmLabel="Cancel order"
          busy={busy}
          onConfirm={() => void confirm()}
          onCancel={() => setAsking(false)}
        />
      )}
    </div>
  );
}
