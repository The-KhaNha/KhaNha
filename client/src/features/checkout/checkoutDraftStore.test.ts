import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../../types/api';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { useAuthStore } = await import('../auth/authStore');
const { useCheckoutDraftStore } = await import('./checkoutDraftStore');
const { attemptCart, useCheckoutKeyStore } = await import('./checkoutKeyStore');

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const user: User = {
  id: 'u1',
  email: 'a@example.com',
  emailVerified: true,
  name: 'Anishka',
  phone: null,
  role: 'CUSTOMER',
  createdAt: '2026-09-28T00:00:00.000Z',
  memberships: [],
  ownedBrands: [],
};

describe('checkoutDraftStore and checkoutKeyStore', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    useCheckoutDraftStore.getState().reset();
    useCheckoutKeyStore.getState().reset();
  });

  it('keeps what was typed in sessionStorage, never localStorage', () => {
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('note', 'Less spicy');
    const saved = JSON.parse(sessionStorage.getItem('khanha_checkout') ?? '{}') as {
      state: Record<string, unknown>;
    };
    expect(saved.state).toEqual({ name: 'Ravi', note: 'Less spicy', phone: null });
    expect(localStorage.getItem('khanha_checkout')).toBeNull();
  });

  // P5 PR 12: a second tab, after the first lost its answer, must send the same key and land on the one order.
  it('keeps the attempt key beside the cart in localStorage, never with the typed details', () => {
    const key = useCheckoutKeyStore.getState().ensureKey('i1×1');
    useCheckoutKeyStore.getState().setOrder('o1');
    const saved = JSON.parse(localStorage.getItem('khanha_checkout_key') ?? '{}') as {
      state: Record<string, unknown>;
    };
    expect(saved.state).toEqual({ idempotencyKey: key, keyCart: 'i1×1', orderId: 'o1' });
    expect(sessionStorage.getItem('khanha_checkout_key')).toBeNull();
  });

  it('creates one idempotency key per attempt and reuses it until reset', () => {
    const key = useCheckoutKeyStore.getState().ensureKey('i1×1');
    expect(key).toMatch(UUID_V4);
    expect(useCheckoutKeyStore.getState().ensureKey('i1×1')).toBe(key);
    useCheckoutKeyStore.getState().reset();
    expect(useCheckoutKeyStore.getState().ensureKey('i1×1')).not.toBe(key);
  });

  // Checkout lets an unanswered Pay's retry past stock flags only for the cart it was sent with (code review, 2026-12-09).
  it('remembers the cart the key was last sent with, and forgets it with the key', () => {
    const { ensureKey } = useCheckoutKeyStore.getState();
    const key = ensureKey(attemptCart([{ lineKey: 'i1', quantity: 2 }]));
    expect(useCheckoutKeyStore.getState().keyCart).toBe(
      attemptCart([{ lineKey: 'i1', quantity: 2 }]),
    );
    expect(attemptCart([{ lineKey: 'i1', quantity: 3 }])).not.toBe(
      useCheckoutKeyStore.getState().keyCart,
    );
    expect(ensureKey('changed')).toBe(key);
    expect(useCheckoutKeyStore.getState().keyCart).toBe('changed');
    // An ITEM_UNAVAILABLE refusal: the key stays for the next Pay, no cart is excused (code review, 2026-12-14).
    useCheckoutKeyStore.getState().releaseCart();
    expect(useCheckoutKeyStore.getState()).toMatchObject({ idempotencyKey: key, keyCart: null });
    useCheckoutKeyStore.getState().dropKey();
    expect(useCheckoutKeyStore.getState()).toMatchObject({ idempotencyKey: null, keyCart: null });
  });

  it('drops the key a draft saved before it moved (khanha_checkout version 1)', async () => {
    sessionStorage.setItem(
      'khanha_checkout',
      JSON.stringify({
        state: { name: 'Ravi', phone: null, note: null, idempotencyKey: 'old', keyCart: 'x' },
        version: 1,
      }),
    );
    await useCheckoutDraftStore.persist.rehydrate();
    expect(JSON.parse(JSON.stringify(useCheckoutDraftStore.getState()))).toEqual({
      name: 'Ravi',
      phone: null,
      note: null,
    });
  });

  it('both are cleared when the user signs out', () => {
    useAuthStore.setState({ user, token: 't' });
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCheckoutKeyStore.getState().ensureKey('i1×1');
    useCheckoutKeyStore.getState().setOrder('o1');
    useAuthStore.setState({ user: null, token: null });
    expect(useCheckoutDraftStore.getState()).toMatchObject({ name: null, phone: null, note: null });
    expect(useCheckoutKeyStore.getState()).toMatchObject({
      idempotencyKey: null,
      keyCart: null,
      orderId: null,
    });
  });
});
