import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../services/api';
import { fetchStoreMenu } from '../../services/stores';
import { claimCartHandoff } from '../../services/whatsapp';
import type { CartHandoff } from '../../types/api';
import { errorText } from '../../lib/errorText';
import { cartHoldsOtherStore } from '../stores/storeRules';
import { useCartStore } from './cartStore';
import { addItemsToCart, REORDER_NOTICE_STATE } from './useReorder';

/** The parameter a WhatsApp chat's "Review and pay" link carries (P7-B PR 26), after `#` (and, from older links, `?`). */
export const HANDOFF_PARAM = 'handoff';

/** A claimed chat cart not yet in this tab's cart: a reload or a failed menu read must not lose it (its link is spent). */
const PENDING_KEY = 'khanha_cart_handoff';

/** What Retry does: claim the token again, or (the handoff already spent) load the menu again for it. */
type Again = 'claim' | { handoff: CartHandoff; replace: boolean } | null;

const GONE =
  'This link has been used or has expired. Tap "Review and pay" in the chat for a new one.';

/** The link's token: in the fragment, which no request carries (so no access log holds it); older links used `?`. */
function linkToken(hash: string, params: URLSearchParams): string | null {
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get(HANDOFF_PARAM);
  return fromHash || params.get(HANDOFF_PARAM) || null;
}

function readPending(): CartHandoff | null {
  try {
    const saved = sessionStorage.getItem(PENDING_KEY);
    return saved ? (JSON.parse(saved) as CartHandoff) : null;
  } catch {
    return null;
  }
}

function writePending(handoff: CartHandoff | null): void {
  try {
    if (handoff) sessionStorage.setItem(PENDING_KEY, JSON.stringify(handoff));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage blocked: the claimed cart lives only as long as this page.
  }
}

const quantityIn = (lines: readonly { quantity: number }[]) =>
  lines.reduce((sum, line) => sum + line.quantity, 0);

/**
 * `/cart#handoff=<token>` (P7-B PR 26): claims the chat's cart once, takes the token out of the address, and adds the
 * items to this store's cart as Order again does (capped by stock, every shortfall listed on the cart page). A cart of
 * another store is replaced only after the customer confirms: render `<ReplaceCartSheet {...replace} />` when set. A
 * request that failed on the way keeps its token for Retry; a used or expired link says so. A claimed cart is kept in
 * this tab until it is in the cart or the customer keeps theirs, so a reload or a failed menu read does not lose it.
 */
export function useCartHandoff() {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const token = useRef<string | null>(null);
  // The token this page already claimed: a claim spends it, so an effect run twice (StrictMode, a remount) claims once.
  const claimedFor = useRef<string | null>(null);
  // A menu read that finishes after the page left, or after a newer landing began, changes nothing.
  const mounted = useRef(false);
  const generation = useRef(0);
  const fromLink = linkToken(hash, params);
  // Busy from the first render when the address carries a link, or a claimed cart waits: both start in an effect.
  const [busy, setBusy] = useState(() => fromLink !== null || readPending() !== null);
  const [error, setError] = useState<{
    message: string;
    unreachable: boolean;
    again: Again;
  } | null>(null);
  const [asking, setAsking] = useState<CartHandoff | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const land = useCallback(
    async (handoff: CartHandoff, agreed: boolean) => {
      const mine = ++generation.current;
      const current = () => mounted.current && mine === generation.current;
      // The cart the customer agreed to replace: another tab changing it meanwhile means asking again.
      const agreedTo = useCartStore.getState().lines;
      setBusy(true);
      setError(null);
      try {
        const menu = await fetchStoreMenu(handoff.store.slug);
        if (!current()) return;
        let replace = agreed;
        if (replace && useCartStore.getState().lines !== agreedTo) {
          // Not the cart they agreed to replace: ask again while it is another store's, else nothing to replace.
          if (cartHoldsOtherStore(useCartStore.getState(), handoff.store.id)) {
            setBusy(false);
            setAsking(handoff);
            return;
          }
          replace = false;
        }
        if (replace) useCartStore.getState().clear();
        const before = quantityIn(useCartStore.getState().lines);
        const notice = addItemsToCart(
          handoff.store,
          handoff.items.map((line) => ({ menuItemId: line.itemId, quantity: line.quantity })),
          menu.categories.flatMap((category) => category.items),
          menu.rules,
          menu.modifierGroups,
        );
        // Kept with the cart only when the chat's items went into it: one already at its limit, or a pre-order cart,
        // takes none, and the order would then not be the chat's.
        const cart = useCartStore.getState();
        if (cart.storeId === handoff.store.id && quantityIn(cart.lines) > before)
          cart.setHandoff(handoff.id);
        writePending(null);
        setBusy(false);
        navigate('/cart', {
          replace: true,
          state: notice.length > 0 ? { [REORDER_NOTICE_STATE]: notice } : null,
        });
      } catch (err) {
        if (!current()) return;
        setBusy(false);
        // The handoff is spent: Retry loads the menu again for the one in hand (also kept for a reload).
        setError({
          message: errorText(err, "We couldn't load the menu. Please try again."),
          unreachable: err instanceof ApiError && err.isUnreachable,
          again: { handoff, replace: agreed },
        });
      }
    },
    [navigate],
  );

  const claimed = useCallback(
    (handoff: CartHandoff) => {
      token.current = null;
      writePending(handoff);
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
      unreachable: err instanceof ApiError && err.isUnreachable,
      again: gone ? null : 'claim',
    });
  }, []);

  useEffect(() => {
    if (fromLink === null) {
      // A cart claimed before a reload (or a failed menu read) and not yet in the cart: offer it again, once.
      const pending = claimedFor.current === null ? readPending() : null;
      claimedFor.current = '';
      if (pending) claimed(pending);
      return;
    }
    if (claimedFor.current === fromLink) return;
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
    onKeep: () => {
      // Their own cart stays and the chat's is let go: nothing to offer again on the next visit.
      writePending(null);
      setAsking(null);
    },
    onReplace: () => {
      setAsking(null);
      void land(asking, true);
    },
  };
  const again = error?.again;

  return {
    busy,
    error: error && {
      message: error.message,
      unreachable: error.unreachable,
      retry: again ? () => retry(again) : null,
    },
    replace,
  };
}
