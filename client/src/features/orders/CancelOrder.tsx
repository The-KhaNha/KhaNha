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
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      // The refund they were shown: the server refuses (and the reload shows the new one) if it would now give less.
      const cancelled = await cancelOrder(order.id, order.cancel?.refundPercent);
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
  if (isTerminal(order.status) || (!order.cancel && !asking && !error)) return null;
  // Only a café's custom policy still allows it once started.
  const started = order.status === 'PREPARING';
  // Before the tap, so the sheet below is not the first they hear of a fee. Whole refund or part, the server's number.
  const free = (order.cancel?.refundPercent ?? 100) >= 100;
  // The café missed its promise: a full refund whatever the policy says, so the offer is a notice, not a fee line.
  const late = offersLateCancel(order);
  const refund =
    order.cancel && order.cancel.refundPaise !== undefined
      ? refundLine(order.cancel.refundPaise)
      : null;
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
          <Button variant="secondary" fullWidth className="mt-3" onClick={() => setAsking(true)}>
            Cancel for a full refund
          </Button>
        </div>
      )}
      {order.cancel && !late && (
        <>
          <Button variant="secondary" fullWidth onClick={() => setAsking(true)}>
            Cancel order
          </Button>
          <p className="mt-2 text-caption text-muted">
            {order.cancel.until ? (
              <>
                {free ? 'Free until' : 'Until'} <TimeText iso={order.cancel.until} />
                {started ? '.' : ', unless the café starts it first.'}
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
      {asking && (
        <ConfirmSheet
          title="Cancel this order?"
          text={
            refund
              ? `${order.store.name} won't make it. ${refund}.`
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
