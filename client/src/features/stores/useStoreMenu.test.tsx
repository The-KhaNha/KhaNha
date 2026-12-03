import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuResponse } from '../../types/api';

const menu = {
  store: { id: 's1' },
  rules: {},
  categories: [
    {
      name: 'Drinks',
      items: [
        {
          id: 't1',
          name: 'Tea',
          price: 20,
          isAvailable: true,
          stockQuantity: null,
          modifierGroupIds: ['g1'],
        },
      ],
    },
  ],
  modifierGroups: {
    g1: {
      id: 'g1',
      name: 'Size',
      minSelect: 0,
      maxSelect: 1,
      options: [{ id: 'o1', name: 'Big', priceDelta: 0, isAvailable: true }],
    },
  },
} as unknown as MenuResponse;

// The store's flags answer through the same hook; null stands for "still loading or failed".
const featuresResult = vi.hoisted(() => ({ data: null as Record<string, boolean> | null }));
vi.mock('../../lib/useResource', () => ({
  useResource: (_fetch: unknown, options: { key: string }) => ({
    data: options.key.startsWith('store-features:') ? featuresResult.data : menu,
    isLoading: false,
    error: null,
    reload: vi.fn(),
  }),
}));
// The page passes its own config in: a second useConfig() would mount a second GET /api/config.
vi.mock('../config/useConfig', () => ({
  useConfig: () => {
    throw new Error('useStoreFeatures must not read the config itself');
  },
}));
const { useCartStore } = await import('../cart/cartStore');
const { useStoreMenu } = await import('./useStoreMenu');
const { useStoreFeatures } = await import('./useStores');

const line = {
  lineKey: 't1:gone',
  menuItemId: 't1',
  name: 'Tea',
  unitPrice: 20,
  options: [{ id: 'gone', groupId: 'g1', groupName: 'Size', name: 'Old', priceDelta: 0 }],
  imageUrl: null,
  quantity: 1,
  maxQuantity: null,
};

beforeEach(() =>
  useCartStore.setState({ storeId: 's1', storeSlug: 'cafe', storeName: 'Cafe', lines: [] }),
);

describe('useStoreMenu', () => {
  it('flags a line that reaches the cart after the menu loaded (another tab)', () => {
    renderHook(() => useStoreMenu('cafe'));
    act(() => useCartStore.setState({ lines: [line] }));
    expect(useCartStore.getState().lines[0]?.optionsStale).toBe(true);
  });

  it('keeps a checkout stock correction when the lines change later with the same menu', () => {
    renderHook(() => useStoreMenu('cafe'));
    act(() => useCartStore.setState({ lines: [{ ...line, lineKey: 't1', options: [] }] }));
    act(() => useCartStore.getState().setAvailability('t1', 1));
    expect(useCartStore.getState().lines[0]?.maxQuantity).toBe(1);
    act(() =>
      useCartStore.setState((s) => ({ lines: s.lines.map((l) => ({ ...l, quantity: 1 })) })),
    );
    expect(useCartStore.getState().lines[0]?.maxQuantity).toBe(1);
  });
});

describe('useStoreFeatures', () => {
  it('falls back to the site-wide flags while the store answer is missing (loading or failed)', () => {
    featuresResult.data = null;
    expect(renderHook(() => useStoreFeatures('s1', { pickup_qr: false })).result.current).toEqual({
      pickup_qr: false,
    });
  });

  it("uses the store's own answer once it arrives", () => {
    featuresResult.data = { pickup_qr: true };
    expect(renderHook(() => useStoreFeatures('s1', { pickup_qr: false })).result.current).toEqual({
      pickup_qr: true,
    });
  });
});
