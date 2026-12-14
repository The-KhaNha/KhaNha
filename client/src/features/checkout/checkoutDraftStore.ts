import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeJSONStorage } from '../../lib/safeStorage';
import { randomUuid } from '../../lib/uuid';

/** The checkout form as typed so far, plus the key that makes a retried "Pay" the same order. null = never typed. */
interface CheckoutDraft {
  name: string | null;
  phone: string | null;
  note: string | null;
  /**
   * One per checkout attempt: sent with POST /api/orders and reused on every retry (a timeout, a refresh while
   * "Processing payment…"), so the server answers with the order it already placed instead of a second one.
   *
   * Only as safe as sessionStorage: when its writes fail (full quota, some WebViews; lib/safeStorage.ts swallows the
   * error) the key lives in memory alone, so a reload while "Placing order…" forgets it, and Place order again sends a
   * new key. If the first request had reached the server, that places a second order. Accepted: before, the failed
   * write threw out of ensureKey() and checkout could not place an order at all.
   */
  idempotencyKey: string | null;
  /**
   * The cart the key was last sent with (`attemptCart`), null with no key. Checkout lets an unanswered Pay's retry past
   * stock flags only while the cart still matches it: an item added since is not the attempt's (code review, 2026-12-09).
   */
  keyCart: string | null;
}

/** A cart as an attempt sent it: each line (item and options) and its quantity, in order. */
export function attemptCart(lines: readonly { lineKey: string; quantity: number }[]): string {
  return lines.map((line) => `${line.lineKey}×${line.quantity}`).join(',');
}

type CheckoutDraftField = 'name' | 'phone' | 'note';

interface CheckoutDraftState extends CheckoutDraft {
  setField: (field: CheckoutDraftField, value: string) => void;
  /** The attempt's key, created on first use, sent now with this cart (`attemptCart`). */
  ensureKey: (cart: string) => string;
  /** A new attempt with the same typed details (the server said the old key placed no order, or another one). */
  dropKey: () => void;
  /** The key stays for the next Pay, but no cart is excused any more (a refusal that did not prove the key unused). */
  releaseCart: () => void;
  /** After the order is placed, or on sign-out: the next order starts blank with a fresh key. */
  reset: () => void;
}

const EMPTY: CheckoutDraft = {
  name: null,
  phone: null,
  note: null,
  idempotencyKey: null,
  keyCart: null,
};

/**
 * sessionStorage, not localStorage: it survives a refresh and Back within this tab (what a customer expects) and
 * dies with the tab, so a typed name or phone never outlives the visit on a shared phone. Also cleared on sign-out by
 * features/auth/authStore.ts, which is always loaded: a subscription here would only exist once this lazy chunk had
 * loaded, and a sign-out before that would leak the draft to the next account (lib/storageKeys.test.ts).
 */
export const useCheckoutDraftStore = create<CheckoutDraftState>()(
  persist(
    (set, get) => ({
      ...EMPTY,
      setField(field, value) {
        set({ [field]: value });
      },
      ensureKey(cart) {
        const idempotencyKey = get().idempotencyKey ?? randomUuid();
        set({ idempotencyKey, keyCart: cart });
        return idempotencyKey;
      },
      dropKey() {
        set({ idempotencyKey: null, keyCart: null });
      },
      releaseCart() {
        set({ keyCart: null });
      },
      reset() {
        set(EMPTY);
      },
    }),
    {
      name: 'fp_checkout',
      version: 1,
      storage: safeJSONStorage(() => sessionStorage),
      partialize: ({ name, phone, note, idempotencyKey, keyCart }): CheckoutDraft => ({
        name,
        phone,
        note,
        idempotencyKey,
        keyCart,
      }),
    },
  ),
);
