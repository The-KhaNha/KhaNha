import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Check, Clock, Wallet } from 'lucide-react';
import type { Order } from '../types/api';
import { documentTitle } from '../appShell';
import { ButtonLink } from '../components/Button';
import { ErrorState } from '../components/ErrorState';
import { DrawnCheck } from '../components/icons/DrawnCheck';
import { Skeleton } from '../components/Skeleton';
import { paysAtCounter } from '../features/orders/orderStatus';
import { orderNumberRef, pickupHeadline } from '../features/orders/pickupRules';
import { useOrder } from '../features/orders/useOrder';
import { formatPrice, formatTime } from '../lib/format';

/** The celebratory moment: drawn check, two rings, then everything staggers in and holds still. */
export function OrderSuccessPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const passedOrder = (location.state as { order?: Order } | null)?.order ?? null;
  const { order, isLoading, error, retry } = useOrder(id, passedOrder);
  // A typed, stale or someone else's id: nothing was placed, so no celebration, and a retry would only 404 again.
  const notFound = !order && error?.status === 404;
  // Celebrate only once an order is known to exist (passed in from checkout, or loaded), or checkout handed one over
  // and the server could not say (unreachable or a 5xx right after checkout keeps "placed, but couldn't load"). A
  // fetch error on a direct link proves nothing, so it gets a neutral retry instead. Latched so a retry, which clears
  // the error while it loads, does not drop back to the loading state and replay the whole celebration.
  const [celebrating, setCelebrating] = useState(false);
  if (!celebrating && !notFound && (order || (error && passedOrder))) {
    setCelebrating(true);
  }
  const unverified = !celebrating && !notFound && !order && error;

  // The route's title is neutral (appShell.ts); the tab names the not-found state for what it is.
  useEffect(() => {
    if (!notFound) return;
    const previous = document.title;
    document.title = documentTitle('Order not found');
    return () => {
      document.title = previous;
    };
  }, [notFound]);

  // Same words as the order page (pages/Order.tsx). An unreachable server or a 5xx below still says "placed".
  if (notFound) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-12 md:max-w-lg">
        <ErrorState
          headingLevel={1}
          title="Unable to load your order."
          message="We couldn't find this order."
          actions={
            <>
              <ButtonLink to="/orders" size="lg" fullWidth>
                View your orders
              </ButtonLink>
              <HomeLink />
            </>
          }
        />
      </main>
    );
  }

  if (unverified) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-12 md:max-w-lg">
        <ErrorState
          headingLevel={1}
          title="Unable to load your order."
          message={error.message}
          onRetry={retry}
          unreachable={error.isUnreachable}
          code={error.code}
        />
      </main>
    );
  }

  // Nothing passed in and nothing loaded yet: a bogus link would otherwise show "Order placed!" until its 404 lands.
  if (!celebrating) {
    return (
      <main
        aria-busy="true"
        className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-3 px-6 py-12 md:max-w-lg"
      >
        <Skeleton className="h-28 w-28" round />
        <Skeleton className="mt-8 h-9 w-48" />
        <Skeleton className="h-16 w-44" />
        <Skeleton className="h-4 w-28" />
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-6 py-12 text-center md:max-w-lg">
      <div className="relative">
        <span
          aria-hidden
          className="absolute inset-0 rounded-full bg-success-500/30 animate-ring"
        />
        <div className="relative grid h-28 w-28 place-items-center rounded-full bg-success-500 text-white shadow-ready animate-check-pop">
          <DrawnCheck className="h-14 w-14" />
        </div>
      </div>

      <h1 className="mt-8 text-number font-extrabold leading-tight animate-fade-up">
        Order placed!
      </h1>

      {order ? (
        <div className="@container mt-2 flex w-full flex-col items-center">
          <p className="w-full text-order-number font-extrabold tabular-nums tracking-tight wrap-anywhere animate-fade-up [animation-delay:80ms]">
            {pickupHeadline(order)}
          </p>
          <div className="flex flex-col items-center animate-fade-up [animation-delay:160ms]">
            <p className="mt-2 text-lead font-semibold text-ink">{order.store.name}</p>
            {orderNumberRef(order) && (
              <p className="mt-0.5 text-caption text-muted">{orderNumberRef(order)}</p>
            )}
            <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-success-50 px-3.5 py-1.5 text-sm font-bold text-success-700">
              {paysAtCounter(order) ? (
                <Wallet className="h-4 w-4 text-success-500" strokeWidth={2.5} aria-hidden />
              ) : (
                <Check className="h-4 w-4 text-success-500" strokeWidth={3} aria-hidden />
              )}
              {formatPrice(order.total)}{' '}
              {paysAtCounter(order)
                ? 'to pay at pickup'
                : order.paymentStatus === 'PAID'
                  ? 'Paid'
                  : 'Payment pending'}
            </span>
            <p className="mt-5 inline-flex items-center gap-2 text-body font-semibold">
              <Clock className="h-4 w-4 text-brand-600" strokeWidth={2.5} aria-hidden /> Ready
              around {formatTime(order.estimatedReadyAt)}
            </p>
            <p className="mt-3 max-w-xs text-body leading-relaxed text-muted">
              Skip the queue and pick it up when it&rsquo;s ready.
            </p>
          </div>
        </div>
      ) : isLoading ? (
        <div className="mt-3 flex w-full flex-col items-center gap-3" aria-busy>
          <Skeleton className="h-16 w-44" />
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-8 w-28" round />
          <Skeleton className="h-4 w-44" />
        </div>
      ) : (
        error && (
          <ErrorState
            compact
            className="mt-4 w-full"
            title="Your order was placed, but we couldn't load its details."
            message={error.message}
            onRetry={retry}
            unreachable={error.isUnreachable}
            code={error.code}
          />
        )
      )}

      <div className="mt-10 flex w-full max-w-xs flex-col items-stretch gap-3 animate-fade-up [animation-delay:240ms]">
        {/* Replaces this page: the order page's Back goes back in history, and must not replay the confirmation. */}
        <ButtonLink to={id ? `/orders/${id}` : '/orders'} replace size="lg" fullWidth>
          Track Order
        </ButtonLink>
        <HomeLink />
      </div>
    </main>
  );
}

function HomeLink() {
  return (
    <Link
      to="/"
      className="inline-flex h-11 items-center justify-center rounded-control text-body font-semibold text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      Back to home
    </Link>
  );
}
