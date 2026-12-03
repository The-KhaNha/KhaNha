import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuResponse } from '../../types/api';
import { ApiError } from '../../services/api';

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

// The store's flags answer through the same hook; null data stands for "still loading or failed".
const featuresResult = vi.hoisted(() => ({
  data: null as Record<string, boolean> | null,
  error: null as unknown,
  reload: (() => {}) as () => void,
}));
vi.mock('../../lib/useResource', () => ({
  useResource: (_fetch: unknown, options: { key: string }) => ({
    data: options.key.startsWith('store-features:') ? featuresResult.data : menu,
    isLoading: false,
    error: options.key.startsWith('store-features:') ? featuresResult.error : null,
    reload: options.key.startsWith('store-features:') ? featuresResult.reload : vi.fn(),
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
const { SAVED_FEATURES_KEY } = await import('./savedFeatures');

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
  const down = new ApiError(0, 'UNREACHABLE', 'offline');
  beforeEach(() => {
    localStorage.clear();
    featuresResult.data = null;
    featuresResult.error = null;
    featuresResult.reload = vi.fn();
  });
  afterEach(() => vi.useRealTimers());

  it("uses the store's own answer and saves it on the device", () => {
    featuresResult.data = { pickup_qr: true };
    const { result } = renderHook(() => useStoreFeatures('s1'));
    expect(result.current.features).toEqual({ pickup_qr: true });
    expect(JSON.parse(localStorage.getItem(SAVED_FEATURES_KEY) ?? '{}')).toEqual({
      s1: { pickup_qr: true },
    });
  });

  it('falls back to the saved copy of that store when the read fails', () => {
    localStorage.setItem(
      SAVED_FEATURES_KEY,
      JSON.stringify({ s1: { pickup_qr: true }, s2: { pickup_qr: false } }),
    );
    featuresResult.error = down;
    const { result } = renderHook(() => useStoreFeatures('s1'));
    expect(result.current.features).toEqual({ pickup_qr: true });
    expect(result.current.usingSaved).toBe(true);
    expect(result.current.failed).toBeNull();
  });

  it('reports not loaded, never the site-wide flags, with no saved copy', () => {
    featuresResult.error = down;
    const { result } = renderHook(() => useStoreFeatures('s1'));
    expect(result.current.features).toBeNull();
    expect(result.current.failed).toBe(down);
    expect(result.current.usingSaved).toBe(false);
  });

  it('stays failed through a retry, so the waiting screen and its pause do not flicker away', () => {
    featuresResult.error = down;
    const { result, rerender } = renderHook(() => useStoreFeatures('s1'));
    expect(result.current.failed).toBe(down);
    // A retry: useResource clears `error` at once while the new request is in flight.
    featuresResult.error = null;
    rerender();
    expect(result.current.failed).toBe(down);
    // The answer arrives: the failure is over.
    featuresResult.data = { pickup_qr: true };
    rerender();
    expect(result.current.failed).toBeNull();
    expect(result.current.features).toEqual({ pickup_qr: true });
  });

  it('asks again while it fails, but not while the tab is hidden', () => {
    vi.useFakeTimers();
    featuresResult.error = down;
    renderHook(() => useStoreFeatures('s1', 4000));
    vi.advanceTimersByTime(3999);
    expect(featuresResult.reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(featuresResult.reload).toHaveBeenCalledTimes(1);

    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    vi.advanceTimersByTime(4000);
    expect(featuresResult.reload).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(featuresResult.reload).toHaveBeenCalledTimes(2);
    hidden.mockRestore();
  });
});
