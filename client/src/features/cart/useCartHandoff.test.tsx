// The cart handoff (P7-B PR 26): /cart#handoff=<token> claims the WhatsApp chat's cart once and fills this store's cart.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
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

/** Another store's cart, as another tab would leave it. */
const cafeCart = () =>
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

const waiting = () =>
  (JSON.parse(sessionStorage.getItem('khanha_cart_handoff') ?? '[]') as CartHandoff[]).map(
    (h) => h.id,
  );

function setup(path = `/cart#handoff=${TOKEN}`) {
  const where = { current: '' as string, state: null as unknown };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
  );
  return renderHook(
    () => {
      const location = useLocation();
      where.current = location.pathname + location.search + location.hash;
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
  sessionStorage.clear();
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

  it('a malformed link says so, with nothing to retry', async () => {
    claimCartHandoff.mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'This link is not valid.'),
    );
    const { result } = setup();
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toBe('This link is not valid.');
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

  it('does nothing without a link, or with an empty one', () => {
    for (const path of ['/cart', '/cart#handoff=', '/cart?handoff=']) {
      const { result, unmount } = setup(path);
      expect(result.current.busy).toBe(false);
      unmount();
    }
    expect(claimCartHandoff).not.toHaveBeenCalled();
  });

  it('still reads a link sent before the token moved after #', async () => {
    const { result } = setup(`/cart?handoff=${TOKEN}`);
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    expect(claimCartHandoff).toHaveBeenCalledWith(TOKEN);
    expect(result.current.where.current).toBe('/cart');
  });

  it('keeps a claimed cart through a failed menu read and a reload, and adds it once', async () => {
    fetchStoreMenu.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'offline'));
    const first = setup();
    await waitFor(() => expect(first.result.current.error?.unreachable).toBe(true));
    first.unmount();
    // The link is spent; the next visit to the cart finds the claimed cart and adds it without claiming again.
    const { result } = setup('/cart');
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    expect(claimCartHandoff).toHaveBeenCalledTimes(1);
    expect(useCartStore.getState().lines).toHaveLength(1);
    expect(result.current.error).toBeNull();
    expect(sessionStorage.getItem('khanha_cart_handoff')).toBeNull();
  });

  it('keeping their own cart lets the chat cart go', async () => {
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
    await waitFor(() => expect(result.current.replace).toBeTruthy());
    act(() => result.current.replace?.onKeep());
    expect(sessionStorage.getItem('khanha_cart_handoff')).toBeNull();
    expect(useCartStore.getState().storeId).toBe('s1');
  });

  it("asks before replacing a pre-order's cart at the same store, and keeps the chat cart", async () => {
    useCartStore.setState({
      storeId: 's2',
      storeSlug: 'bakery',
      storeName: 'Bakery',
      run: {
        runId: 'r1',
        name: 'Ramen night',
        cutoffAt: '2026-12-25T10:00:00.000Z',
        allowNotes: false,
        pickupFrom: '2026-12-25T14:00:00.000Z',
        pickupUntil: '2026-12-25T15:00:00.000Z',
      },
      lines: [
        {
          lineKey: 'c1',
          menuItemId: 'c1',
          options: [],
          name: 'Ramen',
          unitPrice: 200,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.replace?.runs?.from?.runId).toBe('r1'));
    expect(fetchStoreMenu).not.toHaveBeenCalled();
    // "Go to my cart": the pre-order stays, and so does the chat cart, for after it is placed.
    act(() => {
      const ask = result.current.replace;
      if (ask?.runs) ask.onCheckout();
    });
    expect(result.current.replace).toBeFalsy();
    expect(useCartStore.getState().lines[0]?.name).toBe('Ramen');
    expect(waiting()).toEqual(['h1']);
    cleanup();
    const next = setup('/cart');
    await waitFor(() => expect(next.result.current.replace).toBeTruthy());
    await act(async () => next.result.current.replace?.onReplace());
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    expect(useCartStore.getState()).toMatchObject({ run: null, lines: [{ menuItemId: 'b1' }] });
    expect(waiting()).toEqual([]);
  });

  /** A pre-order's cart at the chat's own store: replaced only once confirmed. */
  const preorderCart = () =>
    useCartStore.setState({
      storeId: 's2',
      storeSlug: 'bakery',
      storeName: 'Bakery',
      run: {
        runId: 'r1',
        name: 'Ramen night',
        cutoffAt: '2026-12-25T10:00:00.000Z',
        allowNotes: false,
        pickupFrom: '2026-12-25T14:00:00.000Z',
        pickupUntil: '2026-12-25T15:00:00.000Z',
      },
      lines: [
        {
          lineKey: 'c1',
          menuItemId: 'c1',
          options: [],
          name: 'Ramen',
          unitPrice: 200,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });

  /** Confirms the replacement, then loses the menu read: Retry is offered. */
  async function confirmThenFail() {
    preorderCart();
    fetchStoreMenu.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'offline'));
    const { result } = setup();
    await waitFor(() => expect(result.current.replace).toBeTruthy());
    await act(async () => result.current.replace?.onReplace());
    await waitFor(() => expect(result.current.error?.retry).toBeTypeOf('function'));
    return result;
  }

  it('Retry replaces the cart they confirmed while it is unchanged', async () => {
    const result = await confirmThenFail();
    await act(async () => result.current.error?.retry?.());
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    expect(useCartStore.getState()).toMatchObject({ run: null, lines: [{ menuItemId: 'b1' }] });
  });

  it('Retry asks again when the cart changed since they confirmed', async () => {
    const result = await confirmThenFail();
    act(() => useCartStore.getState().increment('c1'));
    await act(async () => result.current.error?.retry?.());
    await waitFor(() => expect(result.current.replace?.runs?.from?.runId).toBe('r1'));
    expect(useCartStore.getState().lines[0]).toMatchObject({ name: 'Ramen', quantity: 2 });
    expect(waiting()).toEqual(['h1']);
  });

  it('keeps their cart when nothing from the chat can replace it, and says why', async () => {
    preorderCart();
    const { storeId, storeSlug, storeName, run, lines } = useCartStore.getState();
    claimCartHandoff.mockResolvedValue({ ...handoff, items: [{ itemId: 'gone', quantity: 1 }] });
    const { result } = setup();
    await waitFor(() => expect(result.current.replace).toBeTruthy());
    await act(async () => result.current.replace?.onReplace());
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(useCartStore.getState()).toMatchObject({
      storeId,
      storeSlug,
      storeName,
      run,
      lines,
      handoffId: null,
    });
    expect(JSON.stringify(result.current.where.state)).toContain('no longer on the menu');
  });

  it('records no handoff when the chat added nothing to a cart already at its limit', async () => {
    useCartStore.setState({
      storeId: 's2',
      storeSlug: 'bakery',
      storeName: 'Bakery',
      lines: [
        {
          lineKey: 'b1',
          menuItemId: 'b1',
          options: [],
          name: 'Bun',
          unitPrice: 30,
          imageUrl: null,
          quantity: 1,
          maxQuantity: 1,
        },
      ],
    });
    const { result } = setup();
    await waitFor(() => expect(result.current.where.current).toBe('/cart'));
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(fetchStoreMenu).toHaveBeenCalled();
    expect(useCartStore.getState().lines[0]?.quantity).toBe(1);
    expect(useCartStore.getState().handoffId).toBeNull();
  });

  it("asks when another store's cart arrives during the menu read, and keeps the claimed cart waiting", async () => {
    let answer: (value: MenuResponse) => void = () => {};
    fetchStoreMenu.mockReturnValueOnce(new Promise<MenuResponse>((resolve) => (answer = resolve)));
    const { result } = setup();
    await waitFor(() => expect(fetchStoreMenu).toHaveBeenCalled());
    cafeCart();
    await act(async () => answer(menu));
    await waitFor(() => expect(result.current.replace?.toName).toBe('Bakery'));
    expect(useCartStore.getState().storeId).toBe('s1');
    expect(waiting()).toEqual(['h1']);
  });

  it('keeping their own cart lets only that chat cart go; another claimed one is offered next', async () => {
    fetchStoreMenu.mockRejectedValueOnce(new ApiError(0, 'UNREACHABLE', 'offline'));
    const first = setup();
    await waitFor(() => expect(first.result.current.error).not.toBeNull());
    first.unmount();
    cafeCart();
    claimCartHandoff.mockResolvedValueOnce({ ...handoff, id: 'h2' });
    const { result } = setup(`/cart#handoff=${'U'.repeat(32)}`);
    await waitFor(() => expect(waiting()).toEqual(['h1', 'h2']));
    await waitFor(() => expect(result.current.replace).toBeTruthy());
    act(() => result.current.replace?.onKeep());
    expect(waiting()).toEqual(['h1']);
    await waitFor(() => expect(result.current.replace?.toName).toBe('Bakery'));
  });

  it('a claim that ends after its page left is offered by the cart page open now', async () => {
    let answer: (value: CartHandoff) => void = () => {};
    claimCartHandoff.mockReturnValueOnce(new Promise<CartHandoff>((resolve) => (answer = resolve)));
    const first = setup();
    await waitFor(() => expect(claimCartHandoff).toHaveBeenCalled());
    first.unmount();
    setup('/cart');
    await act(async () => answer(handoff));
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    expect(waiting()).toEqual([]);
  });

  it('a menu read that ends after the page left changes nothing', async () => {
    let answer: (value: MenuResponse) => void = () => {};
    fetchStoreMenu.mockReturnValueOnce(new Promise<MenuResponse>((resolve) => (answer = resolve)));
    const { unmount } = setup();
    await waitFor(() => expect(fetchStoreMenu).toHaveBeenCalled());
    unmount();
    await act(async () => answer(menu));
    expect(useCartStore.getState().lines).toEqual([]);
    expect(useCartStore.getState().handoffId).toBeNull();
  });

  it('a cleared cart forgets its handoff', async () => {
    setup();
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    act(() => useCartStore.getState().clear());
    expect(useCartStore.getState().handoffId).toBeNull();
  });

  it('a cart emptied line by line forgets its handoff too', async () => {
    setup();
    await waitFor(() => expect(useCartStore.getState().handoffId).toBe('h1'));
    act(() => useCartStore.getState().decrement(useCartStore.getState().lines[0]!.lineKey));
    expect(useCartStore.getState().lines).toEqual([]);
    expect(useCartStore.getState().handoffId).toBeNull();
  });
});
