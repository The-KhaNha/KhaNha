import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../../types/api';

vi.mock('../../lib/supabase', () => ({
  getSupabase: () => Promise.reject(new Error('not in this test')),
  mayHaveSession: () => false,
}));
const { useAuthStore } = await import('../auth/authStore');
const { attemptCart, useCheckoutDraftStore } = await import('./checkoutDraftStore');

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

describe('checkoutDraftStore', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useCheckoutDraftStore.getState().reset();
  });

  it('keeps what was typed in sessionStorage, never localStorage', () => {
    useCheckoutDraftStore.getState().setField('name', 'Ravi');
    useCheckoutDraftStore.getState().setField('note', 'Less spicy');
    const saved = JSON.parse(sessionStorage.getItem('fp_checkout') ?? '{}') as {
      state: { name: string; note: string; phone: null };
    };
    expect(saved.state).toMatchObject({ name: 'Ravi', note: 'Less spicy', phone: null });
    expect(localStorage.getItem('fp_checkout')).toBeNull();
  });

  it('creates one idempotency key per attempt and reuses it until reset', () => {
    const key = useCheckoutDraftStore.getState().ensureKey('i1×1');
    expect(key).toMatch(UUID_V4);
    expect(useCheckoutDraftStore.getState().ensureKey('i1×1')).toBe(key);
    useCheckoutDraftStore.getState().reset();
    expect(useCheckoutDraftStore.getState().ensureKey('i1×1')).not.toBe(key);
  });

  // Checkout lets an unanswered Pay's retry past stock flags only for the cart it was sent with (code review, 2026-12-09).
  it('remembers the cart the key was last sent with, and forgets it with the key', () => {
    const { ensureKey } = useCheckoutDraftStore.getState();
    const key = ensureKey(attemptCart([{ lineKey: 'i1', quantity: 2 }]));
    expect(useCheckoutDraftStore.getState().keyCart).toBe(
      attemptCart([{ lineKey: 'i1', quantity: 2 }]),
    );
    expect(attemptCart([{ lineKey: 'i1', quantity: 3 }])).not.toBe(
      useCheckoutDraftStore.getState().keyCart,
    );
    expect(ensureKey('changed')).toBe(key);
    expect(useCheckoutDraftStore.getState().keyCart).toBe('changed');
    // An ITEM_UNAVAILABLE refusal: the key stays for the next Pay, no cart is excused (code review, 2026-12-14).
    useCheckoutDraftStore.getState().releaseCart();
    expect(useCheckoutDraftStore.getState()).toMatchObject({ idempotencyKey: key, keyCart: null });
    useCheckoutDraftStore.getState().dropKey();
    expect(useCheckoutDraftStore.getState()).toMatchObject({ idempotencyKey: null, keyCart: null });
  });

  it('is cleared when the user signs out', () => {
    useAuthStore.setState({ user, token: 't' });
    useCheckoutDraftStore.getState().setField('phone', '9876543210');
    useCheckoutDraftStore.getState().ensureKey('i1×1');
    useAuthStore.setState({ user: null, token: null });
    expect(useCheckoutDraftStore.getState()).toMatchObject({
      name: null,
      phone: null,
      note: null,
      idempotencyKey: null,
      keyCart: null,
    });
  });
});
