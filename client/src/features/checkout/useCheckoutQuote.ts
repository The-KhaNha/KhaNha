import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../services/api';
import { quoteCheckout } from '../../services/orders';
import type { CheckoutQuote, CheckoutInput } from '../../types/api';

/** Short enough to feel live, long enough that tapping + several times asks once. */
const QUOTE_DEBOUNCE_MS = 300;

type Items = CheckoutInput['items'];

interface CheckoutQuoteState {
  quote: CheckoutQuote | null;
  error: ApiError | null;
  /** True from a cart change until its answer (or failure) lands; the last quote is dropped meanwhile. */
  loading: boolean;
  retry: () => void;
}

/**
 * The wait and total the server would give this cart now (P6.1). Asked when the page opens and whenever the cart
 * changes, after a short pause; an answer for an older cart is never shown (the request is aborted and ignored).
 * Not a `useResource`: it is a POST, never cached, and the answer is only true for this cart. `items` must keep its
 * identity until the cart changes (memoise it). `onError` sees each failure once, for the caller to act on.
 */
export function useCheckoutQuote(
  items: Items,
  storeId: string | null,
  onError?: (error: ApiError) => void,
  /** The pre-order run the cart is for (P7-B.5); null for an ordinary cart. */
  windowRunId: string | null = null,
): CheckoutQuoteState {
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{
    items: Items;
    storeId: string | null;
    windowRunId: string | null;
    attempt: number;
    quote: CheckoutQuote | null;
    error: ApiError | null;
  } | null>(null);

  useEffect(() => {
    if (items.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      quoteCheckout(
        { items, ...(storeId ? { storeId } : {}), ...(windowRunId ? { windowRunId } : {}) },
        controller.signal,
      )
        .then((quote) => setAnswer({ items, storeId, windowRunId, attempt, quote, error: null }))
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          const error =
            err instanceof ApiError ? err : new ApiError(0, 'UNKNOWN', 'Something went wrong.');
          setAnswer({ items, storeId, windowRunId, attempt, quote: null, error });
          onErrorRef.current?.(error);
        });
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [items, storeId, windowRunId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const current =
    answer?.items === items &&
    answer.storeId === storeId &&
    answer.windowRunId === windowRunId &&
    answer.attempt === attempt;
  return {
    quote: current ? answer.quote : null,
    error: current ? answer.error : null,
    loading: !current,
    retry,
  };
}
