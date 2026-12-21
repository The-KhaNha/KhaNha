import { useEffect } from 'react';
import type { Order } from '../../types/api';
import { useCartStore } from '../cart/cartStore';
import { useCheckoutDraftStore } from './checkoutDraftStore';
import { useCheckoutKeyStore } from './checkoutKeyStore';
import { isAwaitingPayment } from './paymentRules';

/**
 * Empties the cart, the attempt's key and the typed details the first time the order page sees this attempt's order
 * past payment (P5 PR 12), not when checkout starts: a payment that fails or is abandoned comes back to a whole cart.
 * Any other order (an older one opened from the list) leaves them alone.
 */
export function useSettleCheckout(order: Pick<Order, 'id' | 'status'> | null | undefined): void {
  const attemptOrderId = useCheckoutKeyStore((s) => s.orderId);
  const id = order?.id;
  const settled = order ? !isAwaitingPayment(order.status) : false;
  useEffect(() => {
    if (!id || !settled || id !== attemptOrderId) return;
    useCartStore.getState().clear();
    useCheckoutKeyStore.getState().reset();
    useCheckoutDraftStore.getState().reset();
  }, [id, settled, attemptOrderId]);
}
