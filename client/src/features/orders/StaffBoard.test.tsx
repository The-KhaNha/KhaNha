import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '../../types/api';
import { StaffBoard } from './StaffBoard';
import { STAFF_FILTERS } from './orderStatus';
import { OrderDetailSheet } from './OrderDetailSheet';
import { useOrderAlert } from './useOrderAlert';
import { alertKnown } from './boardMemory';
import { fetchStoreOrder, revealCustomerPhone } from '../../services/orders';
import { ApiError } from '../../services/api';

vi.mock('../../services/orders', () => ({
  fetchStoreOrder: vi.fn().mockResolvedValue({ timeline: [] }),
  revealCustomerPhone: vi.fn(),
}));

const now = new Date().toISOString();
const order = (n: number): Order => ({
  preorder: null,
  id: `o${n}`,
  orderNumber: n,
  status: 'PLACED',
  paymentStatus: 'PAID',
  total: 120,
  customerName: `Customer ${n}`,
  hasPhone: false,
  note: null,
  estimatedReadyAt: now,
  holdExpiresAt: null,
  acceptanceDeadline: null,
  promisedReadyAt: null,
  slaBreachedAt: null,
  readyAt: null,
  pickupDeadline: null,
  statusReason: null,
  refunds: [],
  payment: null,
  pickup: null,
  createdAt: now,
  updatedAt: now,
  store: { id: 's1', name: 'Campus Cafe', slug: 'campus-cafe', timezone: 'Asia/Kolkata' },
  items: [
    {
      note: null,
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
    onReject={() => {}}
  />
);

describe('StaffBoard', () => {
  // Cards once sat in groups of 12: when an order before it left, the 13th moved to another group's parent and was
  // remounted, dropping an open confirmation (CodeRabbit on #123).
  it("keeps a card's open reject confirmation when orders before it leave the board", () => {
    const orders = Array.from({ length: 13 }, (_, i) => ({
      ...order(i + 1),
      status: 'AWAITING_ACCEPTANCE' as const,
    }));
    const { rerender } = render(board(orders));
    const last = () => screen.getByText('Customer 13').closest('article')!;
    fireEvent.click(within(last()).getByRole('button', { name: 'Reject' }));
    expect(screen.getByRole('dialog', { name: 'Reject this order?' })).toBeInTheDocument();
    rerender(board(orders.slice(1)));
    expect(screen.getByRole('dialog', { name: 'Reject this order?' })).toBeInTheDocument();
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

  it('drops the status pill only in a lane named for one status, not in the mixed Done lane', () => {
    wide(true);
    render(
      lanesBoard([
        { ...order(1), status: 'PREPARING' },
        { ...order(2), status: 'CANCELLED' },
        { ...order(3), status: 'REJECTED' },
      ]),
    );
    fireEvent.click(screen.getByRole('button', { name: /Show done/ }));
    const tile = (n: number) => within(screen.getByText(`Customer ${n}`).closest('article')!);
    expect(tile(1).queryByText('Preparing')).toBeNull();
    expect(tile(2).getByText('Cancelled')).toBeInTheDocument();
    expect(tile(3).getByText('Rejected')).toBeInTheDocument();
  });

  it('keeps the one list on a phone', () => {
    wide(false);
    render(lanesBoard([order(1)]));
    expect(screen.queryByRole('region', { name: 'New' })).toBeNull();
    expect(screen.getByText('Customer 1')).toBeInTheDocument();
  });

  // CodeRabbit on #234: an empty search returned before the warning, so a failed poll looked like "no match".
  it('keeps the connection warning visible when a search matches nothing', () => {
    wide(false);
    const orders = [order(1)];
    render(
      <StaffBoard
        orders={orders}
        visible={[]}
        isLoading={false}
        error={new ApiError(0, 'NETWORK', 'Offline')}
        filter={STAFF_FILTERS[0]!}
        pendingIds={new Set()}
        actionErrors={{}}
        freshIds={new Set()}
        leavingIds={new Set()}
        onRetry={() => {}}
        onShowAll={() => {}}
        onChangeStatus={() => {}}
        layout="lanes"
        search="zzz"
      />,
    );
    expect(screen.getByText('No order matches.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Connection lost');
    expect(screen.getByLabelText('Search orders')).toBeInTheDocument();
  });

  it("shows the dashboard's action (Pause online orders) beside the connection warning, only while it shows", () => {
    wide(false);
    const props = {
      orders: [order(1)],
      visible: [order(1)],
      isLoading: false,
      filter: STAFF_FILTERS[0]!,
      pendingIds: new Set<string>(),
      actionErrors: {},
      freshIds: new Set<string>(),
      leavingIds: new Set<string>(),
      onRetry: () => {},
      onShowAll: () => {},
      onChangeStatus: () => {},
      connectionAction: <button type="button">Pause online orders</button>,
    };
    const { rerender } = render(
      <StaffBoard {...props} error={new ApiError(0, 'NETWORK', 'Offline')} />,
    );
    expect(screen.getByRole('button', { name: 'Pause online orders' })).toBeInTheDocument();
    rerender(<StaffBoard {...props} error={null} />);
    expect(screen.queryByRole('button', { name: 'Pause online orders' })).toBeNull();
    // And when the orders never loaded at all: the error screen offers it too.
    rerender(
      <StaffBoard
        {...props}
        orders={null}
        visible={[]}
        error={new ApiError(0, 'NETWORK', 'Offline')}
      />,
    );
    expect(screen.getByText('Unable to load orders.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause online orders' })).toBeInTheDocument();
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

  // CodeRabbit on #234: a failed history refresh kept the old timeline and hid the retry.
  it('keeps the history and offers a retry when a later refresh fails', async () => {
    vi.mocked(fetchStoreOrder).mockResolvedValueOnce({
      timeline: [],
    } as unknown as Awaited<ReturnType<typeof fetchStoreOrder>>);
    const sheet = (o: Order) => (
      <OrderDetailSheet
        storeId="s1"
        order={o}
        pending={false}
        offline={false}
        onChangeStatus={() => {}}
        onClose={() => {}}
      />
    );
    const { rerender } = render(sheet(order(1)));
    await screen.findByRole('heading', { name: 'History' });
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /try again|retry/i })).toBeNull();
    vi.mocked(fetchStoreOrder).mockRejectedValueOnce(new ApiError(500, 'x', 'Boom'));
    rerender(sheet({ ...order(1), updatedAt: new Date(Date.now() + 1000).toISOString() }));
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe('useOrderAlert', () => {
  const tones = vi.fn();
  const closed = vi.fn();
  class FakeAudio {
    currentTime = 0;
    destination = {};
    resume = () => Promise.resolve();
    close = () => {
      closed();
      return Promise.resolve();
    };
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
    localStorage.clear();
    alertKnown.clear();
    tones.mockClear();
    closed.mockClear();
  });

  it('closes its AudioContext once when the board unmounts, and not before', () => {
    vi.stubGlobal('AudioContext', FakeAudio);
    const { result, unmount } = renderHook(() => useOrderAlert([order(1)], 's1'));
    act(() => result.current.toggle(true));
    expect(closed).not.toHaveBeenCalled();
    unmount();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('remembers the switch on this device and starts the audio on the first tap after a reload', () => {
    vi.stubGlobal('AudioContext', FakeAudio);
    const first = renderHook(() => useOrderAlert([order(1)], 's1'));
    act(() => first.result.current.toggle(true));
    first.unmount();
    const { result, rerender } = renderHook(({ orders }) => useOrderAlert(orders, 's1'), {
      initialProps: { orders: [order(1)] as Order[] | null },
    });
    expect(result.current.on).toBe(true);
    rerender({ orders: [order(1), order(2)] }); // no gesture yet: no sound
    expect(tones).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    rerender({ orders: [order(1), order(2), order(3)] });
    expect(tones).toHaveBeenCalledTimes(2);
    act(() => result.current.toggle(false));
    expect(localStorage.getItem('khanha_board_sound')).toBeNull();
  });

  it('plays only for a new PLACED order, once, and never before the switch is on or for the first load', () => {
    vi.stubGlobal('AudioContext', FakeAudio);
    const first = [order(1)];
    const { result, rerender } = renderHook(({ orders }) => useOrderAlert(orders, 's1'), {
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
    const { result, rerender } = renderHook(({ orders, store }) => useOrderAlert(orders, store), {
      initialProps: { orders: [order(1)] as Order[] | null, store: 's1' },
    });
    act(() => result.current.toggle(true));
    const waiting = [order(7), order(8)];
    rerender({ orders: waiting, store: 'other' });
    expect(tones).not.toHaveBeenCalled();
    rerender({ orders: [...waiting, order(9)], store: 'other' });
    expect(tones).toHaveBeenCalledTimes(2);
  });

  it('rings for an order that arrived between two mounts, at once after an earlier tap', () => {
    vi.stubGlobal('AudioContext', FakeAudio);
    localStorage.setItem('khanha_board_sound', '1');
    renderHook(() => useOrderAlert([], 's1')).unmount();
    Object.defineProperty(navigator, 'userActivation', {
      value: { hasBeenActive: true, isActive: true },
      configurable: true,
    });
    const { rerender } = renderHook(({ orders }) => useOrderAlert(orders, 's1'), {
      initialProps: { orders: null as Order[] | null },
    });
    rerender({ orders: [order(2)] });
    expect(tones).toHaveBeenCalledTimes(2);
    delete (navigator as { userActivation?: unknown }).userActivation;
  });

  it('waits for a tap once the last one has gone stale, and until the audio really starts', async () => {
    const resume = vi
      .fn()
      .mockReturnValueOnce(new Promise<void>(() => {})) // refused: stays pending
      .mockResolvedValue(undefined);
    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudio {
        resume = resume;
      },
    );
    localStorage.setItem('khanha_board_sound', '1');
    Object.defineProperty(navigator, 'userActivation', {
      value: { hasBeenActive: true, isActive: false },
      configurable: true,
    });
    renderHook(() => useOrderAlert([], 's1'));
    expect(resume).not.toHaveBeenCalled();
    const fire = async (type: string) => {
      await act(async () => {
        window.dispatchEvent(new Event(type));
      });
    };
    await fire('pointerdown');
    await fire('pointerup');
    expect(resume).toHaveBeenCalledTimes(2);
    await fire('pointerdown'); // running now: no longer listening
    expect(resume).toHaveBeenCalledTimes(2);
    delete (navigator as { userActivation?: unknown }).userActivation;
  });
});
