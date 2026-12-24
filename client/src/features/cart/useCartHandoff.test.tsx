// The cart handoff (P7-B PR 26): /cart?handoff=<token> claims the WhatsApp chat's cart once and fills this store's cart.
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartHandoff, MenuResponse } from '../../types/api';

const { fetchStoreMenu, claimCartHandoff } = vi.hoisted(() => ({
  fetchStoreMenu: vi.fn(),
  claimCartHandoff: vi.fn<(token: string) => Promise<CartHandoff>>(),
}));
vi.mock('../../services/stores', () => ({ fetchStoreMenu }));
vi.mock('../../services/whatsapp', () => ({ claimCartHandoff }));
const { useCartStore } = await import('./cartStore');
const { useCartHandoff } = await import('./useCartHandoff');
const { ApiError } = await import('../../services/api');

const TOKEN = 'T'.repeat(32);
const bun = {
  id: 'b1',
  name: 'Bun',
  price: 30,
  imageUrl: null,
  isAvailable: true,
  stockQuantity: 1,
};
const menu = { categories: [{ name: 'Bakes', items: [bun] }] } as unknown as MenuResponse;
const handoff: CartHandoff = {
  id: 'h1',
  store: { id: 's2', slug: 'bakery', name: 'Bakery' },
  items: [
    { itemId: 'b1', quantity: 2 },
    { itemId: 'gone', quantity: 1 },
  ],
};

function setup(path = `/cart?handoff=${TOKEN}`) {
  const where = { current: '' as string, state: null as unknown };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
  );
  return renderHook(
    () => {
      const location = useLocation();
      where.current = location.pathname + location.search;
      where.state = location.state;
      return { ...useCartHandoff(), where };
    },
    // StrictMode runs the effect twice: a claim spends the token, so it must still be sent once.
    { wrapper, reactStrictMode: true },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchStoreMenu.mockResolvedValue(menu);
  claimCartHandoff.mockResolvedValue(handoff);
  useCartStore.getState().clear();
});

describe('useCartHandoff', () => {
  it('claims once, takes the token out of the address, and fills the cart; shortfalls are listed', async () => {
    const { result } = setup();
    expect(result.current.busy).toBe(true);
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(1));
    expect(claimCartHandoff).toHaveBeenCalledTimes(1);
    expect(claimCartHandoff).toHaveBeenCalledWith(TOKEN);
    expect(result.current.where.current).toBe('/cart');
    // One left: the sold-short line and the item no longer on the menu are named, not dropped silently.
    expect(useCartStore.getState().lines[0]).toMatchObject({ menuItemId: 'b1', quantity: 1 });
    expect(JSON.stringify(result.current.where.state)).toContain('only 1 left');
    expect(JSON.stringify(result.current.where.state)).toContain('no longer on the menu');
    expect(useCartStore.getState()).toMatchObject({ storeId: 's2', handoffId: 'h1' });
    expect(result.current.busy).toBe(false);
  });

  it('a used or expired link says so, with nothing to retry', async () => {
    claimCartHandoff.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Not found'));
    const { result } = setup();
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toMatch(/used or has expired/);
    expect(result.current.error?.retry).toBeNull();
  });

  it('a claim lost on the way keeps its token for Retry', async () => {
    claimCartHandoff.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'offline'));
    const { result } = setup();
    await waitFor(() => expect(result.current.error?.retry).toBeTypeOf('function'));
    await act(async () => result.current.error?.retry?.());
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    expect(claimCartHandoff).toHaveBeenLastCalledWith(TOKEN);
  });

  it("asks before replacing another store's cart", async () => {
    useCartStore.setState({
      storeId: 's1',
      storeSlug: 'cafe',
      storeName: 'Cafe',
      lines: [
        {
          lineKey: 'c1',
          menuItemId: 'c1',
          options: [],
          name: 'Tea',
          unitPrice: 20,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.replace?.toName).toBe('Bakery'));
    expect(fetchStoreMenu).not.toHaveBeenCalled();
    await act(async () => result.current.replace?.onReplace());
    await waitFor(() => expect(useCartStore.getState().storeId).toBe('s2'));
    expect(useCartStore.getState().handoffId).toBe('h1');
  });

  it('does nothing without a link', () => {
    const { result } = setup('/cart');
    expect(result.current.busy).toBe(false);
    expect(claimCartHandoff).not.toHaveBeenCalled();
  });

  it('a cleared cart forgets its handoff', async () => {
    setup();
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    act(() => useCartStore.getState().clear());
    expect(useCartStore.getState().handoffId).toBeNull();
  });
});
