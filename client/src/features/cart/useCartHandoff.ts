import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../services/api';
import { fetchStoreMenu } from '../../services/stores';
import { claimCartHandoff } from '../../services/whatsapp';
import type { CartHandoff } from '../../types/api';
import { errorText } from '../../lib/errorText';
import { cartHoldsOtherStore } from '../stores/storeRules';
import { useCartStore, type CartLine } from './cartStore';
import { addItemsToCart, REORDER_NOTICE_STATE } from './useReorder';

/** The parameter a WhatsApp chat's "Review and pay" link carries (P7-B PR 26), after `#` (and, from older links, `?`). */
export const HANDOFF_PARAM = 'handoff';

/** Claimed chat carts not yet in this tab's cart, by id: a reload or a failed menu read must not lose one (its link is spent). */
const PENDING_KEY = 'khanha_cart_handoff';

/** Fired when a claim finishes after its page left: the cart page open now offers it. */
const PENDING_EVENT = 'khanha:cart-handoff-pending';

/** What Retry does: claim the token again, or (the handoff already spent) load the menu again for it. */
type Again = 'claim' | { handoff: CartHandoff; agreedTo: CartLine[] | null } | null;

const GONE =
  'This link has been used or has expired. Tap "Review and pay" in the chat for a new one.';

/** The link's token: in the fragment, which no request carries (so no access log holds it); older links used `?`. */
function linkToken(hash: string, params: URLSearchParams): string | null {
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get(HANDOFF_PARAM);
  return fromHash || params.get(HANDOFF_PARAM) || null;
}

function readPending(): CartHandoff[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as CartHandoff[]) : [];
  } catch {
    return [];
  }
}

function writePending(list: CartHandoff[]): void {
  try {
    if (list.length > 0) sessionStorage.setItem(PENDING_KEY, JSON.stringify(list));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage blocked: a claimed cart lives only as long as this page.
  }
}

const keepPending = (handoff: CartHandoff) =>
  writePending([...readPending().filter((h) => h.id !== handoff.id), handoff]);
const dropPending = (id: string) => writePending(readPending().filter((h) => h.id !== id));

const quantityIn = (lines: readonly { quantity: number }[]) =>
  lines.reduce((sum, line) => sum + line.quantity, 0);

/** A pre-order's cart takes nothing else (P7-B.5), its own store's included: asked about like another store's. */
const mustAsk = (storeId: string) => {
  const cart = useCartStore.getState();
  return cartHoldsOtherStore(cart, storeId) || (cart.lines.length > 0 && cart.run !== null);
};

/**
 * `/cart#handoff=<token>` (P7-B PR 26): claims the chat's cart once, takes the token out of the address, and adds the
 * items to this store's cart as Order again does (capped by stock, every shortfall listed on the cart page). A cart of
 * another store, or a pre-order's, is replaced only after the customer confirms: render
 * `<ReplaceCartSheet {...replace} />` when set. A request that failed on the way keeps its token for Retry; a used or
 * expired link says so. A claimed cart is kept in this tab until it is in the cart or the customer keeps theirs, so a
 * reload or a failed menu read does not lose it.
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
  const [busy, setBusy] = useState(() => fromLink !== null || readPending().length > 0);
  const [error, setError] = useState<{
    message: string;
    unreachable: boolean;
    again: Again;
  } | null>(null);
  const [asking, setAsking] = useState<CartHandoff | null>(null);
  // land and claimed offer the next waiting cart through it (they are defined in that order).
  const offerNext = useRef<() => void>(() => {});

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const land = useCallback(
    // `agreedTo`: the cart the customer confirmed replacing, kept through a Retry (null: not asked).
    async (handoff: CartHandoff, agreedTo: CartLine[] | null) => {
      const mine = ++generation.current;
      const current = () => mounted.current && mine === generation.current;
      setBusy(true);
      setError(null);
      try {
        const menu = await fetchStoreMenu(handoff.store.slug);
        if (!current()) return;
        // Replaced only if it is still the cart they agreed to; one changed since (here or in another tab) that would
        // refuse the items is asked about (again), and the claimed cart stays waiting.
        const replace = useCartStore.getState().lines === agreedTo;
        if (!replace && mustAsk(handoff.store.id)) {
          setBusy(false);
          setAsking(handoff);
          return;
        }
        const kept = useCartStore.getState();
        if (replace) kept.clear();
        const before = quantityIn(useCartStore.getState().lines);
        const notice = addItemsToCart(
          handoff.store,
          handoff.items.map((line) => ({ menuItemId: line.itemId, quantity: line.quantity })),
          menu.categories.flatMap((category) => category.items),
          menu.rules,
          menu.modifierGroups,
        );
        // Kept with the cart only when the chat's items went into it: one already at its limit takes none, and the
        // order would then not be the chat's.
        const cart = useCartStore.getState();
        // Nothing of the chat's could be added: their own cart is not lost for it.
        if (replace && cart.lines.length === 0) useCartStore.setState(kept);
        else if (cart.storeId === handoff.store.id && quantityIn(cart.lines) > before)
          cart.setHandoff(handoff.id);
        dropPending(handoff.id);
        setBusy(false);
        navigate('/cart', {
          replace: true,
          state: notice.length > 0 ? { [REORDER_NOTICE_STATE]: notice } : null,
        });
        offerNext.current();
      } catch (err) {
        if (!current()) return;
        setBusy(false);
        // The handoff is spent: Retry loads the menu again for the one in hand (also kept for a reload).
        setError({
          message: errorText(err, "We couldn't load the menu. Please try again."),
          unreachable: err instanceof ApiError && err.isUnreachable,
          again: { handoff, agreedTo },
        });
      }
    },
    [navigate],
  );

  const claimed = useCallback(
    (handoff: CartHandoff) => {
      token.current = null;
      keepPending(handoff);
      // The page left while the claim ran: the cart page open now (if any) offers it.
      if (!mounted.current) return void window.dispatchEvent(new Event(PENDING_EVENT));
      setBusy(false);
      if (mustAsk(handoff.store.id)) setAsking(handoff);
      else void land(handoff, null);
    },
    [land],
  );

  const refused = useCallback((err: unknown) => {
    setBusy(false);
    const gone = err instanceof ApiError && err.status === 404;
    // A malformed link (400) is refused the same way every time: no Retry.
    const final = gone || (err instanceof ApiError && err.status === 400);
    if (final) token.current = null;
    setError({
      message: gone ? GONE : errorText(err, "We couldn't open your cart. Please try again."),
      unreachable: err instanceof ApiError && err.isUnreachable,
      again: final ? null : 'claim',
    });
  }, []);

  useEffect(() => {
    offerNext.current = () => {
      const [next] = readPending();
      if (next) claimed(next);
    };
  }, [claimed]);

  useEffect(() => {
    const late = () => offerNext.current();
    window.addEventListener(PENDING_EVENT, late);
    return () => window.removeEventListener(PENDING_EVENT, late);
  }, []);

  useEffect(() => {
    if (fromLink === null) {
      // Carts claimed before a reload (or a failed menu read) and not yet in the cart: offered again, once.
      const first = claimedFor.current === null;
      claimedFor.current = '';
      if (first) offerNext.current();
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
    if (again !== 'claim') return void land(again.handoff, again.agreedTo);
    if (!token.current) return;
    setBusy(true);
    setError(null);
    claimCartHandoff(token.current).then(claimed, refused);
  }

  const onReplace = () => {
    if (!asking) return;
    setAsking(null);
    void land(asking, useCartStore.getState().lines);
  };
  const cart = useCartStore.getState();
  const replace =
    asking &&
    (cart.run && !cartHoldsOtherStore(cart, asking.store.id)
      ? {
          // "Place your cart first": the chat cart stays waiting, and is offered at the next visit to the cart.
          runs: { from: cart.run, to: null },
          onCheckout: () => setAsking(null),
          onKeep: () => setAsking(null),
          onReplace,
        }
      : {
          fromName: cart.storeName ?? 'another store',
          toName: asking.store.name,
          onKeep: () => {
            // Their own cart stays and this chat cart is let go; any other waiting one is offered next.
            dropPending(asking.id);
            setAsking(null);
            offerNext.current();
          },
          onReplace,
        });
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
