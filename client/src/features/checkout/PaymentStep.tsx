import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ErrorState } from '../../components/ErrorState';
import { ApiError } from '../../services/api';
import { abandonCheckout, confirmPayment, newPaymentSession } from '../../services/checkout';
import type { Order } from '../../types/api';
import { useCheckoutKeyStore } from './checkoutKeyStore';
import { usePaymentLauncher } from './paymentSession';

type Step = 'confirming' | 'notCompleted' | 'expired' | ApiError;

interface PaymentStepProps {
  order: Pick<Order, 'id' | 'status'>;
  /** The order as the server answered it: the page shows it at once instead of waiting for its next poll. */
  onOrder: (order: Order) => void;
}

const asApiError = (err: unknown) =>
  err instanceof ApiError ? err : new ApiError(0, 'UNKNOWN', 'Something went wrong.');

/**
 * The order page for an order still about paying (P5 PR 12). On arrival it asks the server once (the server asks the
 * provider; the browser's return proves nothing), then shows what came back: placed (the page moves on), not completed
 * (Try again on the same checkout, or Cancel), or expired (back to the cart, which is whole). It never offers a second
 * payment before the server has said the first did not go through.
 */
export function PaymentStep({ order, onOrder }: PaymentStepProps) {
  const navigate = useNavigate();
  const dropKey = useCheckoutKeyStore((s) => s.dropKey);
  // Only this order's attempt: an old abandoned order opened beside a checkout in progress (its provider page still
  // open) must not take that checkout's key, or the next Pay holds a second order that can be paid too (code review).
  const dropOwnKey = useCallback(() => {
    if (useCheckoutKeyStore.getState().orderId === order.id) dropKey();
  }, [order.id, dropKey]);
  const openPaymentSession = usePaymentLauncher();
  const [step, setStep] = useState<Step>('confirming');
  const [busy, setBusy] = useState<'retry' | 'cancel' | null>(null);
  // Back from the payment page Try again opened can restore this page from the back/forward cache as it was left,
  // mid-"retry": both buttons must work again (Checkout.tsx does the same for Pay).
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  const confirm = useCallback(async () => {
    setStep('confirming');
    try {
      const confirmed = await confirmPayment(order.id);
      // Still waiting: the provider said the payment failed. Anything else is placed (or rejected and refunded).
      if (confirmed.status === 'PENDING_PAYMENT') setStep('notCompleted');
      onOrder(confirmed);
    } catch (err) {
      const apiError = asApiError(err);
      if (apiError.code === 'PAYMENT_NOT_COMPLETED') setStep('notCompleted');
      else if (apiError.code === 'CHECKOUT_EXPIRED') {
        // That checkout can no longer be paid: the next Pay is a new attempt with a new key.
        dropOwnKey();
        setStep('expired');
      } else setStep(apiError);
    }
  }, [order.id, onOrder, dropOwnKey]);

  // Once per order, StrictMode's second effect included: a confirm is cheap but never needs saying twice.
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (asked.current === order.id) return;
    asked.current = order.id;
    void confirm();
  }, [order.id, confirm]);

  async function tryAgain() {
    setBusy('retry');
    try {
      const { order: current, payment } = await newPaymentSession(order.id);
      if (payment) {
        await openPaymentSession(payment.session);
        return;
      }
      // Paid meanwhile (the provider's webhook got there first).
      onOrder(current);
    } catch (err) {
      const apiError = asApiError(err);
      if (apiError.code === 'CHECKOUT_EXPIRED') {
        dropOwnKey();
        setStep('expired');
      } else setStep(apiError);
    }
    setBusy(null);
  }

  async function cancel() {
    setBusy('cancel');
    try {
      await abandonCheckout(order.id);
      dropOwnKey();
      navigate('/cart', { replace: true });
    } catch (err) {
      setStep(asApiError(err));
      setBusy(null);
    }
  }

  if (step === 'confirming') {
    return (
      // min-h-52: the room of the "Payment not completed" card that replaces it at 360px, so nothing below jumps
      // (CLS 0.069 before; e2e/checkout.spec.ts "holds the room").
      <Card
        padding="lg"
        className="flex min-h-52 flex-col justify-center text-center"
        aria-live="polite"
      >
        <p role="status" className="text-body font-semibold">
          Confirming your payment…
        </p>
        <p className="mt-1 text-caption text-muted">This takes a few seconds.</p>
      </Card>
    );
  }

  if (step === 'expired') {
    return (
      <ErrorState
        compact
        title="This checkout has expired."
        message="Nothing was charged. Your cart is still here."
        actions={
          <Button size="lg" onClick={() => navigate('/cart', { replace: true })}>
            Back to cart
          </Button>
        }
      />
    );
  }

  if (step === 'notCompleted') {
    return (
      <Card padding="lg" className="min-h-52">
        <h2 className="text-body font-extrabold">Payment not completed</h2>
        <p className="mt-1 text-caption text-muted">
          Your items are still held. If money left your account, we'll confirm your order in a few
          minutes, or refund it.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Button
            size="lg"
            loading={busy === 'retry'}
            disabled={busy !== null}
            onClick={() => void tryAgain()}
          >
            Try again
          </Button>
          <Button
            size="lg"
            variant="secondary"
            loading={busy === 'cancel'}
            disabled={busy !== null}
            onClick={() => void cancel()}
          >
            Cancel
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <ErrorState
      compact
      title="We couldn't check your payment."
      message={step.message}
      unreachable={step.isUnreachable}
      code={step.code}
      onRetry={() => void confirm()}
    />
  );
}
