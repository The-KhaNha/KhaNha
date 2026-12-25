import { useCallback, useEffect, useRef } from 'react';
import { leavePage } from '../../lib/leavePage';
import { ApiError } from '../../services/api';
import type { CheckoutSession } from '../../types/api';

/** The providers' browser scripts. Third-party scripts, not our API: they are loaded here, never through services/. */
const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';
const RAZORPAY_SDK_URL = 'https://checkout.razorpay.com/v1/checkout.js';
/** A slow connection gets this long to fetch the SDK before the customer is told and offered a retry. */
const SDK_LOAD_TIMEOUT_MS = 15_000;

interface CashfreeInstance {
  checkout(options: { paymentSessionId: string; redirectTarget: '_self' }): Promise<unknown>;
}

interface RazorpayOptions {
  key: string;
  order_id: string;
  prefill?: { name?: string; contact?: string };
  handler: () => void;
  modal: { ondismiss: () => void };
}

declare global {
  interface Window {
    Cashfree?: (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance;
    Razorpay?: new (options: RazorpayOptions) => { open(): void };
  }
}

const loads = new Map<string, Promise<void>>();

const unavailable = () =>
  new ApiError(
    0,
    'PAYMENT_SDK_UNAVAILABLE',
    "We couldn't open the payment page. Check your connection and try again.",
  );

/** Adds a script once; a failed or timed-out load is forgotten so the next call tries again. */
function loadSdk(url: string, ready: () => boolean): Promise<void> {
  if (ready()) return Promise.resolve();
  const pending = loads.get(url);
  if (pending) return pending;
  const load = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      loads.delete(url);
      reject(unavailable());
    };
    const timer = setTimeout(fail, SDK_LOAD_TIMEOUT_MS);
    script.onload = () => {
      clearTimeout(timer);
      if (ready()) resolve();
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  loads.set(url, load);
  return load;
}

/**
 * Sends the customer to pay: a redirect session is a plain navigation; an SDK session loads its provider's script
 * (only now, so the cost is paid by the customers who use it). Cashfree's navigates to its own page; Razorpay's opens
 * a popup, and whether it is paid or closed the customer goes on to the order's page, which reads the outcome from
 * our API. Rejects with an ApiError when the script cannot be loaded or reports an error, for the screen's own retry.
 * Nothing opens once `signal` is aborted: the page that asked was left while its answer or the script was on the way.
 */
export async function openPaymentSession(
  session: CheckoutSession,
  signal?: AbortSignal,
): Promise<void> {
  if (session.mode === 'redirect') {
    if (signal?.aborted) return;
    leavePage(session.url);
    return;
  }
  if (session.provider === 'razorpay') {
    await loadSdk(RAZORPAY_SDK_URL, () => Boolean(window.Razorpay));
    if (signal?.aborted) return;
    const Razorpay = window.Razorpay;
    if (!Razorpay) throw unavailable();
    const done = () => leavePage(session.returnUrl);
    new Razorpay({
      key: session.keyId,
      order_id: session.orderId,
      ...(session.prefill && { prefill: session.prefill }),
      handler: done,
      modal: { ondismiss: done },
    }).open();
    return;
  }
  await loadSdk(CASHFREE_SDK_URL, () => Boolean(window.Cashfree));
  if (signal?.aborted) return;
  const cashfree = window.Cashfree;
  if (!cashfree) throw unavailable();
  // The SDK resolves, not rejects, with { error } when it cannot open the session.
  const result = await cashfree({ mode: session.environment }).checkout({
    paymentSessionId: session.sessionId,
    redirectTarget: '_self',
  });
  if (result && typeof result === 'object' && 'error' in result && result.error)
    throw unavailable();
}

/**
 * openPaymentSession bound to the calling page's lifetime: once the page unmounts (Back while the SDK loads), the
 * launch it started opens nothing. The controller is made in the effect, so StrictMode's rehearsal cannot leave it
 * aborted.
 */
export function usePaymentLauncher(): (session: CheckoutSession) => Promise<void> {
  const live = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    live.current = controller;
    return () => controller.abort();
  }, []);
  return useCallback((session) => openPaymentSession(session, live.current?.signal), []);
}
