import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '../../types/api';
import { StaffBoard } from './StaffBoard';
import { STAFF_FILTERS } from './orderStatus';
import { OrderDetailSheet } from './OrderDetailSheet';
import { useOrderAlert } from './useOrderAlert';
import { revealCustomerPhone } from '../../services/orders';

vi.mock('../../services/orders', () => ({
  fetchStoreOrder: vi.fn().mockResolvedValue({ timeline: [] }),
  revealCustomerPhone: vi.fn(),
}));

const now = new Date().toISOString();
const order = (n: number): Order => ({
  id: `o${n}`,
  orderNumber: n,
  status: 'PLACED',
  paymentStatus: 'PAID',
  total: 120,
  customerName: `Customer ${n}`,
  customerPhone: null,
  hasPhone: false,
  note: null,
  estimatedReadyAt: now,
  holdExpiresAt: null,
  payment: null,
  pickup: null,
  createdAt: now,
  updatedAt: now,
  store: { id: 's1', name: 'Campus Cafe', slug: 'campus-cafe' },
  items: [
    {
      id: `l${n}`,
      menuItemId: 'i1',
      name: 'Cold Coffee',
      unitPrice: 120,
      quantity: 1,
      lineTotal: 120,
    },
  ],
});

const board = (visible: Order[]) => (
  <StaffBoard
    orders={visible}
    visible={visible}
    isLoading={false}
    error={null}
    filter={STAFF_FILTERS[0]!}
    pendingIds={new Set()}
    actionErrors={{}}
    freshIds={new Set()}
    leavingIds={new Set()}
    onRetry={() => {}}
    onShowAll={() => {}}
    onChangeStatus={() => {}}
  />
);

describe('StaffBoard', () => {
  // Cards once sat in groups of 12: when an order before it left, the 13th moved to another group's parent and was
  // remounted, dropping an open "Cancel order" confirmation (CodeRabbit on #123).
  it("keeps a card's open cancel confirmation when orders before it leave the board", () => {
    const orders = Array.from({ length: 13 }, (_, i) => order(i + 1));
    const { rerender } = render(board(orders));
    const last = () => screen.getByText('Customer 13').closest('article')!;
    fireEvent.click(within(last()).getByRole('button', { name: /Cancel order/ }));
    expect(within(last()).getByRole('button', { name: /Yes, cancel order/ })).toBeInTheDocument();
    rerender(board(orders.slice(1)));
    expect(within(last()).getByRole('button', { name: /Yes, cancel order/ })).toBeInTheDocument();
  });
});

describe('StaffBoard lanes', () => {
  afterEach(() => vi.unstubAllGlobals());
  const wide = (matches: boolean) =>
    vi.stubGlobal('matchMedia', () => ({
      matches,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  const lanesBoard = (orders: Order[], search = '') => (
    <StaffBoard
      orders={orders}
      visible={orders}
      isLoading={false}
      error={null}
      filter={STAFF_FILTERS[0]!}
      pendingIds={new Set()}
      actionErrors={{}}
      freshIds={new Set()}
      leavingIds={new Set()}
      onRetry={() => {}}
      onShowAll={() => {}}
      onChangeStatus={() => {}}
      layout="lanes"
      search={search}
    />
  );

  it('shows a column per stage from tablet width, with Done behind a toggle, and the search narrows them', () => {
    wide(true);
    const orders = [
      order(1),
      { ...order(2), status: 'PREPARING' as const },
      { ...order(3), status: 'COLLECTED' as const },
    ];
    const { rerender } = render(lanesBoard(orders));
    for (const name of ['New', 'Preparing', 'Ready'])
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Done' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show done \(1\)/ }));
    expect(
      within(screen.getByRole('region', { name: 'Done' })).getByText('Customer 3'),
    ).toBeInTheDocument();
    rerender(lanesBoard(orders, 'customer 2'));
    expect(screen.queryByText('Customer 1')).toBeNull();
    expect(
      within(screen.getByRole('region', { name: 'Preparing' })).getByText('Customer 2'),
    ).toBeInTheDocument();
  });

  it('keeps the one list on a phone', () => {
    wide(false);
    render(lanesBoard([order(1)]));
    expect(screen.queryByRole('region', { name: 'New' })).toBeNull();
    expect(screen.getByText('Customer 1')).toBeInTheDocument();
  });
});

describe('OrderDetailSheet Call', () => {
  it('asks for the number once however often Call is tapped, then offers a tel: link', async () => {
    vi.mocked(revealCustomerPhone).mockResolvedValue('98765 43210');
    render(
      <OrderDetailSheet
        storeId="s1"
        order={{ ...order(1), hasPhone: true }}
        pending={false}
        offline={false}
        onChangeStatus={() => {}}
        onClose={() => {}}
      />,
    );
    const call = screen.getByRole('button', { name: 'Call' });
    fireEvent.click(call);
    fireEvent.click(call);
    fireEvent.click(call);
    const link = await screen.findByRole('link', { name: /98765 43210/ });
    expect(link).toHaveAttribute('href', 'tel:9876543210');
    expect(revealCustomerPhone).toHaveBeenCalledTimes(1);
  });

  it('offers no Call when the customer left no number', () => {
    render(
      <OrderDetailSheet
        storeId="s1"
        order={order(1)}
        pending={false}
        offline={false}
        onChangeStatus={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Call' })).toBeNull();
  });
});

describe('useOrderAlert', () => {
  const tones = vi.fn();
  class FakeAudio {
    currentTime = 0;
    destination = {};
    resume = () => Promise.resolve();
    createGain = () => ({
      gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect: (n: unknown) => n,
    });
    createOscillator = () => ({
      frequency: {},
      connect: (n: unknown) => n,
      start: () => tones(),
      stop() {},
    });
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    tones.mockClear();
  });

  it('plays only for a new PLACED order, once, and never before the switch is on or for the first load', () => {
    vi.stubGlobal('AudioContext', FakeAudio);
    const first = [order(1)];
    const { result, rerender } = renderHook(({ orders }) => useOrderAlert(orders), {
      initialProps: { orders: first as Order[] | null },
    });
    rerender({ orders: [...first, order(2)] }); // arrives while the switch is off
    expect(tones).not.toHaveBeenCalled();
    act(() => result.current.toggle(true));
    rerender({ orders: [...first, order(2)] }); // same orders, new objects
    expect(tones).not.toHaveBeenCalled();
    rerender({ orders: [...first, order(2), order(3)] });
    expect(tones).toHaveBeenCalledTimes(2); // one chime = two notes
    rerender({ orders: [...first, order(2), order(3)] });
    expect(tones).toHaveBeenCalledTimes(2);
  });

  it('starts afresh at another store: the orders already waiting there do not ring', () => {
    vi.stubGlobal('AudioContext', FakeAudio);
    const { result, rerender } = renderHook(({ orders }) => useOrderAlert(orders), {
      initialProps: { orders: [order(1)] as Order[] | null },
    });
    act(() => result.current.toggle(true));
    const elsewhere = (n: number) => ({ ...order(n), store: { ...order(n).store, id: 'other' } });
    rerender({ orders: [elsewhere(7), elsewhere(8)] });
    expect(tones).not.toHaveBeenCalled();
    rerender({ orders: [elsewhere(7), elsewhere(8), elsewhere(9)] });
    expect(tones).toHaveBeenCalledTimes(2);
  });
});
