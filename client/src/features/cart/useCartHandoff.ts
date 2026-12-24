import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../services/api';
import { fetchStoreMenu } from '../../services/stores';
import { claimCartHandoff } from '../../services/whatsapp';
import type { CartHandoff } from '../../types/api';
import { errorText } from '../../lib/errorText';
import { cartHoldsOtherStore } from '../stores/storeRules';
import { useCartStore } from './cartStore';
import { addItemsToCart, REORDER_NOTICE_STATE } from './useReorder';

/** The query parameter a WhatsApp chat's "Review and pay" link carries (P7-B PR 26). */
export const HANDOFF_PARAM = 'handoff';

/** What Retry does: claim the token again, or (the handoff already spent) load the menu again for it. */
type Again = 'claim' | { handoff: CartHandoff; replace: boolean } | null;

const GONE =
  'This link has been used or has expired. Tap "Review and pay" in the chat for a new one.';

/**
 * `/cart?handoff=<token>` (P7-B PR 26): claims the chat's cart once, takes the token out of the address, and adds the
 * items to this store's cart as Order again does (capped by stock, every shortfall listed on the cart page). A cart of
 * another store is replaced only after the customer confirms: render `<ReplaceCartSheet {...replace} />` when set. A
 * request that failed on the way keeps its token for Retry; a used or expired link says so.
 */
export function useCartHandoff() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = useRef<string | null>(null);
  // The token this page already claimed: a claim spends it, so an effect run twice (StrictMode, a remount) claims once.
  const claimedFor = useRef<string | null>(null);
  // Busy from the first render when the address carries a link: the claim starts in an effect.
  const [busy, setBusy] = useState(() => params.has(HANDOFF_PARAM));
  const [error, setError] = useState<{ message: string; again: Again } | null>(null);
  const [asking, setAsking] = useState<CartHandoff | null>(null);

  const land = useCallback(
    async (handoff: CartHandoff, replace: boolean) => {
      setBusy(true);
      setError(null);
      try {
        const menu = await fetchStoreMenu(handoff.store.slug);
        if (replace) useCartStore.getState().clear();
        const notice = addItemsToCart(
          handoff.store,
          handoff.items.map((line) => ({ menuItemId: line.itemId, quantity: line.quantity })),
          menu.categories.flatMap((category) => category.items),
          menu.rules,
          menu.modifierGroups,
        );
        // Kept with the cart only when the chat's items went into it (a pre-order cart takes none).
        const cart = useCartStore.getState();
        if (
          cart.storeId === handoff.store.id &&
          cart.lines.some((line) => handoff.items.some((i) => i.itemId === line.menuItemId))
        )
          cart.setHandoff(handoff.id);
        setBusy(false);
        navigate('/cart', {
          replace: true,
          state: notice.length > 0 ? { [REORDER_NOTICE_STATE]: notice } : null,
        });
      } catch (err) {
        setBusy(false);
        // The handoff is spent: Retry loads the menu again for the one in hand.
        setError({
          message: errorText(err, "We couldn't load the menu. Please try again."),
          again: { handoff, replace },
        });
      }
    },
    [navigate],
  );

  const claimed = useCallback(
    (handoff: CartHandoff) => {
      token.current = null;
      setBusy(false);
      if (cartHoldsOtherStore(useCartStore.getState(), handoff.store.id)) setAsking(handoff);
      else void land(handoff, false);
    },
    [land],
  );

  const refused = useCallback((err: unknown) => {
    setBusy(false);
    const gone = err instanceof ApiError && err.status === 404;
    if (gone) token.current = null;
    setError({
      message: gone ? GONE : errorText(err, "We couldn't open your cart. Please try again."),
      again: gone ? null : 'claim',
    });
  }, []);

  const fromLink = params.get(HANDOFF_PARAM);
  useEffect(() => {
    if (!fromLink || claimedFor.current === fromLink) return;
    claimedFor.current = fromLink;
    token.current = fromLink;
    // Out of the address at once: a reload or a shared screenshot must not carry it.
    navigate('/cart', { replace: true });
    claimCartHandoff(fromLink).then(claimed, refused);
  }, [fromLink, navigate, claimed, refused]);

  function retry(again: Exclude<Again, null>) {
    if (again !== 'claim') return void land(again.handoff, again.replace);
    if (!token.current) return;
    setBusy(true);
    setError(null);
    claimCartHandoff(token.current).then(claimed, refused);
  }

  const replace = asking && {
    fromName: useCartStore.getState().storeName ?? 'another store',
    toName: asking.store.name,
    onKeep: () => setAsking(null),
    onReplace: () => {
      setAsking(null);
      void land(asking, true);
    },
  };
  const again = error?.again;

  return {
    busy,
    error: error && { message: error.message, retry: again ? () => retry(again) : null },
    replace,
  };
}
