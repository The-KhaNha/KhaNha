import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderStatus } from '../../types/api';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { useCartStore } = await import('../cart/cartStore');
const { useCheckoutDraftStore } = await import('./checkoutDraftStore');
const { useCheckoutKeyStore } = await import('./checkoutKeyStore');
const { useSettleCheckout } = await import('./useSettleCheckout');

const LINE = {
  lineKey: 'i1',
  menuItemId: 'i1',
  options: [],
  name: 'Espresso',
  unitPrice: 90,
  imageUrl: null,
  quantity: 1,
  maxQuantity: null,
};

beforeEach(() => {
  useCartStore.setState({ lines: [LINE] });
  useCheckoutDraftStore.getState().setField('name', 'Ravi');
  useCheckoutKeyStore.getState().reset();
  useCheckoutKeyStore.getState().ensureKey('i1×1');
  useCheckoutKeyStore.getState().setOrder('o1');
});

describe('useSettleCheckout', () => {
  it.each(['PENDING_PAYMENT', 'ABANDONED'] as OrderStatus[])(
    'keeps the cart, the key and the details while the order is %s',
    (status) => {
      renderHook(() => useSettleCheckout({ id: 'o1', status }));
      expect(useCartStore.getState().lines).toHaveLength(1);
      expect(useCheckoutKeyStore.getState().idempotencyKey).not.toBeNull();
    },
  );

  it.each(['PLACED', 'AWAITING_ACCEPTANCE', 'REJECTED'] as OrderStatus[])(
    'empties them the first time this attempt’s order is %s',
    (status) => {
      renderHook(() => useSettleCheckout({ id: 'o1', status }));
      expect(useCartStore.getState().lines).toEqual([]);
      expect(useCheckoutKeyStore.getState()).toMatchObject({ idempotencyKey: null, orderId: null });
      expect(useCheckoutDraftStore.getState().name).toBeNull();
    },
  );

  it('leaves them alone for any other order', () => {
    renderHook(() => useSettleCheckout({ id: 'o2', status: 'PLACED' }));
    expect(useCartStore.getState().lines).toHaveLength(1);
    expect(useCheckoutKeyStore.getState().orderId).toBe('o1');
  });
});
