import { useCallback, useEffect, useRef } from 'react';
import { leavePage } from '../../lib/leavePage';
import { ApiError } from '../../services/api';
import type { CheckoutSession } from '../../types/api';

/** The provider's browser SDK. A third-party script, not our API: it is loaded here, never through services/. */
const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';
/** A slow connection gets this long to fetch the SDK before the customer is told and offered a retry. */
const SDK_LOAD_TIMEOUT_MS = 15_000;

interface CashfreeInstance {
  checkout(options: { paymentSessionId: string; redirectTarget: '_self' }): Promise<unknown>;
}

declare global {
  interface Window {
    Cashfree?: (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance;
  }
}

let sdkLoad: Promise<void> | null = null;

const unavailable = () =>
  new ApiError(
    0,
    'PAYMENT_SDK_UNAVAILABLE',
    "We couldn't open the payment page. Check your connection and try again.",
  );

/** Adds the SDK's script once; a failed or timed-out load is forgotten so the next call tries again. */
function loadCashfreeSdk(): Promise<void> {
  if (window.Cashfree) return Promise.resolve();
  if (sdkLoad) return sdkLoad;
  sdkLoad = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = CASHFREE_SDK_URL;
    script.async = true;
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      sdkLoad = null;
      reject(unavailable());
    };
    const timer = setTimeout(fail, SDK_LOAD_TIMEOUT_MS);
    script.onload = () => {
      clearTimeout(timer);
      if (window.Cashfree) resolve();
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return sdkLoad;
}

/**
 * Sends the customer to pay: a redirect session is a plain navigation; a Cashfree session loads its SDK (only now, so
 * the cost is paid by the customers who use it) and lets it navigate to the provider's page. Rejects with an ApiError
 * when the SDK cannot be loaded or reports an error, for the screen's own retry. Nothing opens once `signal` is
 * aborted: the page that asked was left while the SDK loaded.
 */
export async function openPaymentSession(
  session: CheckoutSession,
  signal?: AbortSignal,
): Promise<void> {
  if (session.mode === 'redirect') {
    leavePage(session.url);
    return;
  }
  await loadCashfreeSdk();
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
