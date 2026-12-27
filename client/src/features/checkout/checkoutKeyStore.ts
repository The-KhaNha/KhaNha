import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeJSONStorage } from '../../lib/safeStorage';
import { randomUuid } from '../../lib/uuid';

/**
 * A cart as an attempt sent it: each line (item and options) and its quantity, in order, and the pre-order run it was
 * for. The same lines for another run are another attempt: its key would be refused as reused, never replayed.
 */
export function attemptCart(
  lines: readonly { lineKey: string; quantity: number }[],
  runId: string | null = null,
): string {
  const cart = lines.map((line) => `${line.lineKey}×${line.quantity}`).join(',');
  return runId ? `${runId}|${cart}` : cart;
}

interface CheckoutKey {
  /**
   * One per checkout attempt, sent with POST /api/checkout and reused on every retry (a timeout, a refresh while
   * "Starting payment…", a second tab), so the server answers with the checkout it already started instead of
   * holding and charging for a second one.
   */
  idempotencyKey: string | null;
  /**
   * The cart the key was last sent with (`attemptCart`), null with no key. Checkout lets an unanswered Pay's retry past
   * stock flags only while the cart still matches it: an item added since is not the attempt's (code review, 2026-12-09).
   */
  keyCart: string | null;
  /** The order the attempt started: the order page clears the cart once it sees this order paid. */
  orderId: string | null;
}

interface CheckoutKeyState extends CheckoutKey {
  /** The attempt's key, created on first use, sent now with this cart (`attemptCart`). */
  ensureKey: (cart: string) => string;
  /** A new attempt (the server said the old key started no checkout, another one, or one that can no longer be paid). */
  dropKey: () => void;
  /** The key stays for the next Pay, but no cart is excused any more (a refusal that did not prove the key unused). */
  releaseCart: () => void;
  setOrder: (orderId: string) => void;
  /** Once the order is paid, or on sign-out: the next checkout starts with a fresh key. */
  reset: () => void;
}

const EMPTY: CheckoutKey = { idempotencyKey: null, keyCart: null, orderId: null };

/**
 * localStorage, beside the cart, not the tab's sessionStorage (P5 PR 12): a retry from a second tab after the first
 * lost its answer sends the same key and lands on the one order, instead of charging a second. It holds ids only;
 * still cleared on sign-in and sign-out by features/auth/authStore.ts (lib/storageKeys.test.ts).
 *
 * When storage writes fail (full quota, some WebViews; lib/safeStorage.ts swallows the error) the key lives in memory
 * alone, so a reload while "Starting payment…" forgets it, and Pay again sends a new key. Accepted: the first checkout
 * is never paid, and its hold runs out and gives the stock back.
 */
export const useCheckoutKeyStore = create<CheckoutKeyState>()(
  persist(
    (set, get) => ({
      ...EMPTY,
      ensureKey(cart) {
        const idempotencyKey = get().idempotencyKey ?? randomUuid();
        set({ idempotencyKey, keyCart: cart });
        return idempotencyKey;
      },
      dropKey() {
        set(EMPTY);
      },
      releaseCart() {
        set({ keyCart: null });
      },
      setOrder(orderId) {
        set({ orderId });
      },
      reset() {
        set(EMPTY);
      },
    }),
    {
      name: 'khanha_checkout_key',
      version: 1,
      storage: safeJSONStorage(() => localStorage),
      partialize: ({ idempotencyKey, keyCart, orderId }): CheckoutKey => ({
        idempotencyKey,
        keyCart,
        orderId,
      }),
    },
  ),
);
