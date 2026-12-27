import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MenuItem, MenuResponse } from '../../types/api';
import { cartHoldsOtherStore } from '../stores/storeRules';
import { sameKind } from './cartRules';
import { useCartStore, type CartOption, type CartRun, type CartStoreRef } from './cartStore';
import { ReplaceCartSheet } from './ReplaceCartSheet';
import { AddToCartContext, type AddToCart } from './useAddToCart';

interface AddToCartProviderProps {
  store: CartStoreRef;
  /** The store's limits: they replace the old cart's the moment the cart switches. */
  rules: MenuResponse['rules'];
  children: ReactNode;
}

/**
 * The column of one store's menu (a plain div). Everything under it adds through `useAddToCart`, which asks before a cart that holds
 * another store's items is replaced (the sheet is rendered here, once, whichever card was tapped).
 */
export function AddToCartProvider({ store, rules, children }: AddToCartProviderProps) {
  const [pending, setPending] = useState<{
    item: MenuItem;
    quantity: number;
    options: CartOption[];
    run: CartRun | null;
    /** Why it asks: another store's cart, or another pickup's (a pre-order run, or now). */
    reason: 'store' | 'run';
  } | null>(null);
  const fromName = useCartStore((s) => s.storeName);
  const fromRun = useCartStore((s) => s.run);
  const navigate = useNavigate();

  const addToCart = useCallback<AddToCart>(
    (item, quantity = 1, options = [], run = null) => {
      const cart = useCartStore.getState();
      const reason = cartHoldsOtherStore(cart, store.id)
        ? 'store'
        : sameKind(cart, run)
          ? null
          : 'run';
      if (reason) {
        setPending({ item, quantity, options, run, reason });
        return false;
      }
      cart.add(item, quantity, store, options, run);
      return true;
    },
    [store],
  );

  const replace = useCallback(() => {
    if (!pending) return;
    const cart = useCartStore.getState();
    cart.clear();
    cart.setLimits(rules);
    cart.add(pending.item, pending.quantity, store, pending.options, pending.run);
    setPending(null);
  }, [pending, rules, store]);
  const keep = useCallback(() => setPending(null), []);
  const checkout = useCallback(() => {
    setPending(null);
    void navigate('/cart');
  }, [navigate]);

  return (
    <AddToCartContext.Provider value={addToCart}>
      <div>{children}</div>
      {pending?.reason === 'store' && (
        <ReplaceCartSheet
          fromName={fromName ?? 'another store'}
          toName={store.name}
          onReplace={replace}
          onKeep={keep}
        />
      )}
      {pending?.reason === 'run' && (
        <ReplaceCartSheet
          runs={{ from: fromRun, to: pending.run }}
          onCheckout={checkout}
          onReplace={replace}
          onKeep={keep}
        />
      )}
    </AddToCartContext.Provider>
  );
}
