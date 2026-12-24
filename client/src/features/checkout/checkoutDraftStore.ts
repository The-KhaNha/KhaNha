import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeJSONStorage } from '../../lib/safeStorage';

/** The checkout form as typed so far. null = never typed. The attempt's key is checkoutKeyStore's. */
interface CheckoutDraft {
  name: string | null;
  phone: string | null;
  note: string | null;
}

type CheckoutDraftField = keyof CheckoutDraft;

interface CheckoutDraftState extends CheckoutDraft {
  setField: (field: CheckoutDraftField, value: string) => void;
  /** After the order is paid, or on sign-out: the next order starts blank. */
  reset: () => void;
}

const EMPTY: CheckoutDraft = { name: null, phone: null, note: null };

/**
 * sessionStorage, not localStorage: it survives a refresh and Back within this tab (what a customer expects, and the
 * trip to the payment page and back) and dies with the tab, so a typed name or phone never outlives the visit on a
 * shared phone. Also cleared on sign-out by features/auth/authStore.ts, which is always loaded: a subscription here
 * would only exist once this lazy chunk had loaded, and a sign-out before that would leak the draft to the next
 * account (lib/storageKeys.test.ts).
 */
export const useCheckoutDraftStore = create<CheckoutDraftState>()(
  persist(
    (set) => ({
      ...EMPTY,
      setField(field, value) {
        set({ [field]: value });
      },
      reset() {
        set(EMPTY);
      },
    }),
    {
      name: 'khanha_checkout',
      // 2: the key left for khanha_checkout_key (P5 PR 12); an old draft's key is dropped with it.
      version: 2,
      migrate: (persisted) => {
        const {
          name = null,
          phone = null,
          note = null,
        } = (persisted ?? {}) as Partial<CheckoutDraft>;
        return { name, phone, note };
      },
      storage: safeJSONStorage(() => sessionStorage),
      partialize: ({ name, phone, note }): CheckoutDraft => ({ name, phone, note }),
    },
  ),
);
