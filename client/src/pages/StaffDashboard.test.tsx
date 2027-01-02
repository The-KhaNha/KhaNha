import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { LangContext, loadCatalog } from '../lib/i18n';
import { ApiError } from '../services/api';
import { makeOrder } from '../test/orderFixture';

// jsdom has none; the filter row's edge fades use it.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
const boardRenders = vi.hoisted(() => ({ count: 0 }));
// Stable, as useResource's data is: a new array every render would read as a new poll.
const settingsRead = vi.hoisted(() => ({
  current: {
    features: { pickup_qr: true } as Record<string, boolean> | null,
    failed: null as unknown,
    usingSaved: false,
    retry: () => {},
  },
}));
const board = vi.hoisted(() => ({ orders: [] as never[], mutate: vi.fn(), retry: vi.fn() }));
const updatedAt = vi.hoisted(() => Date.now());
const runsRead = vi.hoisted(() => ({ data: null as unknown, error: null as unknown }));
const boardProps = vi.hoisted(() => ({
  orders: [] as { id: string }[] | null,
  preorders: undefined as undefined | { waiting: { id: string }[] },
  fresh: [] as string[],
}));
vi.mock('../features/orders/useOrderRuns', () => ({
  useOrderRuns: () => ({ ...runsRead, reload: () => {} }),
}));
vi.mock('../features/orders/StaffBoard', () => ({
  StaffBoard: ({
    onVerify,
    onChangeStatus,
    onReject,
    actionErrors,
    connectionAction,
    orders,
    preorders,
    freshIds,
    onOpen,
  }: {
    onOpen?: (o: { id: string }) => void;
    freshIds: ReadonlySet<string>;
    orders: { id: string }[] | null;
    preorders?: { waiting: { id: string }[] };
    onReject?: (o: unknown, choice: unknown) => void;
    onVerify?: (o: unknown) => void;
    onChangeStatus: (
      o: never,
      status: 'PREPARING' | 'CANCELLED',
      cancel?: { reason: string; note?: string },
    ) => void;
    actionErrors: Record<string, string>;
    connectionAction?: React.ReactNode;
  }) => {
    boardRenders.count += 1;
    boardProps.orders = orders;
    boardProps.preorders = preorders;
    boardProps.fresh = [...freshIds];
    return (
      <>
        {onVerify && (
          <button type="button" onClick={() => onVerify({ id: 'o1' })}>
            Hand over
          </button>
        )}
        <button type="button" onClick={() => onChangeStatus({ id: 'o1' } as never, 'PREPARING')}>
          Start
        </button>
        <button
          type="button"
          onClick={() =>
            onChangeStatus({ id: 'o1' } as never, 'CANCELLED', {
              reason: 'TOO_BUSY',
              note: 'back at 5',
            })
          }
        >
          Cancel with a reason
        </button>
        <button
          type="button"
          onClick={() =>
            onReject?.(
              { id: 'o1', items: [{ menuItemId: 'm1' }] },
              { reason: 'OUT_OF_STOCK', soldOut: true },
            )
          }
        >
          Reject
        </button>
        {[...(preorders?.waiting ?? []), ...(orders ?? [])].map((o) => (
          <button key={o.id} type="button" onClick={() => onOpen?.(o)}>
            Open {o.id}
          </button>
        ))}
        <p data-testid="action-errors">{JSON.stringify(actionErrors)}</p>
        {connectionAction}
      </>
    );
  },
}));
// A chunk that never arrives: the Suspense fallback stays on screen.
vi.mock('../features/orders/VerifyPickup', () => new Promise(() => {}));
vi.mock('../features/config/useConfig', async (original) => {
  const real = await original<typeof import('../features/config/useConfig')>();
  return {
    ...real,
    useConfig: () => {
      const c = real.useConfig();
      return { ...c, features: { ...c.features, pickup_qr: true } };
    },
  };
});
const ordersFor = vi.hoisted(() => vi.fn());
vi.mock('../features/orders/useOrders', () => ({
  useOrders: (options: unknown) => {
    ordersFor(options);
    return {
      orders: board.orders,
      isLoading: false,
      error: null,
      retry: board.retry,
      mutate: board.mutate,
      updatedAt,
    };
  },
}));
vi.mock('../features/stock/StockList', () => ({
  StockList: ({ store }: { store: { id: string } }) => <p>Stock list of {store.id}</p>,
}));
const chatsRead = vi.hoisted(() => ({
  data: null as null | { inbox: boolean; chats: unknown[] },
  enabled: [] as boolean[],
  error: null as null | { message: string; isUnreachable: boolean },
  reload: vi.fn(),
}));
vi.mock('../features/whatsapp/useChats', () => ({
  useChats: (_storeId: string, enabled: boolean) => {
    chatsRead.enabled.push(enabled);
    return {
      data: chatsRead.data,
      isLoading: false,
      error: chatsRead.error,
      reload: chatsRead.reload,
    };
  },
}));
vi.mock('../features/stores/useStores', () => ({
  useStores: () => ({
    stores: null,
    isLoading: false,
    error: null,
    retry: () => {},
    updatedAt: null,
  }),
  useStoreByRef: () => ({ store: undefined, mutate: () => {} }),
  useStoreFeatures: () => settingsRead.current,
}));
const command = vi.hoisted(() => vi.fn());
vi.mock('../services/orders', async (original) => ({
  ...(await original<typeof import('../services/orders')>()),
  commandOrder: command,
  rejectOrder: rejectCall,
  fetchStoreOrder: vi.fn().mockResolvedValue({ timeline: [] }),
}));
const rejectCall = vi.hoisted(() => vi.fn());
const soldOutCall = vi.hoisted(() => vi.fn());
vi.mock('../services/stock', async (original) => ({
  ...(await original<typeof import('../services/stock')>()),
  markSoldOut: soldOutCall,
}));
const pause = vi.hoisted(() => vi.fn());
vi.mock('../services/stores', async (original) => ({
  ...(await original<typeof import('../services/stores')>()),
  pauseStore: pause,
}));
const myBrands = vi.hoisted(() => ({ data: null as unknown, error: null, reload: () => {} }));
vi.mock('../features/manage/useManage', () => ({ useMyBrands: () => myBrands }));
const { useAuthStore } = await import('../features/auth/authStore');
const { RequireMembership } = await import('../features/auth/RequireMembership');
const { StaffDashboardPage } = await import('./StaffDashboard');

const member = (slug: string, role: 'STAFF' | 'MANAGER' = 'STAFF') => ({
  storeId: `id-${slug}`,
  storeSlug: slug,
  storeName: `Store ${slug}`,
  role,
});
function signInAt(...slugs: string[]) {
  useAuthStore.setState({
    token: 't',
    user: {
      id: 'u',
      name: 'U',
      email: 'u@example.test',
      emailVerified: true,
      phone: null,
      role: 'CUSTOMER',
      createdAt: '2026-11-01T00:00:00Z',
      memberships: slugs.map((s) => member(s)),
      ownedBrands: [],
    },
  });
}

describe('StaffDashboardPage clock', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // The header's clock ticks every second; the board holds up to hundreds of cards, so a tick must not re-render it.
  it('ticks the header clock without re-rendering the board', () => {
    signInAt('cafe');
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const afterMount = boardRenders.count;
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(boardRenders.count).toBe(afterMount);
  });
});

describe('the staff board per store', () => {
  it('drops the filter chips where the lanes show, and keeps them on a phone', () => {
    // Only matchMedia is swapped and put back: unstubbing every global would drop the file's own stubs.
    const original = window.matchMedia;
    const at = (matches: boolean) => {
      vi.stubGlobal('matchMedia', () => ({
        matches,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      signInAt('cafe');
      return render(
        <MemoryRouter initialEntries={['/staff/cafe']}>
          <Routes>
            <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
          </Routes>
        </MemoryRouter>,
      );
    };
    const wide = at(true);
    expect(screen.getByRole('button', { name: 'Pause orders' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Filter orders' })).toBeNull();
    wide.unmount();
    at(false);
    expect(screen.getByRole('group', { name: 'Filter orders' })).toBeInTheDocument();
    window.matchMedia = original;
  });

  it('reads the orders of the store in the URL, by its id', () => {
    signInAt('cafe', 'bistro');
    render(
      <MemoryRouter initialEntries={['/staff/bistro']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(ordersFor).toHaveBeenLastCalledWith({ audience: 'staff', storeId: 'id-bistro' });
    // The staff Orders tab (hidden on the board) opens this store next.
    expect(sessionStorage.getItem('khanha_last_store')).toBe('bistro');
    expect(screen.getByRole('button', { name: 'Pause orders' })).toBeDisabled();
  });
});

describe('when the café settings cannot be read', () => {
  const renderBoard = () => {
    signInAt('cafe');
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
  };
  const fresh = { ...settingsRead.current };
  afterEach(() => {
    settingsRead.current = fresh;
    pause.mockReset();
  });

  it('waits with no saved copy: no board, a Retry, and Pause online orders with its message', async () => {
    const retry = vi.fn();
    settingsRead.current = {
      features: null,
      failed: new ApiError(0, 'UNREACHABLE', 'offline'),
      usingSaved: false,
      retry,
    };
    pause.mockResolvedValue({});
    renderBoard();
    expect(screen.getByText("Can't load this café's settings — retrying")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hand over' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Pause online orders' }));
    expect(screen.getByLabelText(/Message for customers/)).toHaveValue(
      'Taking orders in person only for now',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Until I resume' }));
    await vi.waitFor(() =>
      expect(pause).toHaveBeenCalledWith('id-cafe', {
        reason: 'Taking orders in person only for now',
      }),
    );
  });

  it('shows the board on the saved copy, with a note', () => {
    settingsRead.current = { ...fresh, usingSaved: true };
    renderBoard();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Using saved café settings — reconnecting',
    );
    expect(screen.getByRole('button', { name: 'Hand over' })).toBeInTheDocument();
  });
});

describe('the Stock view', () => {
  const renderBoard = (membership: Record<string, unknown>) => {
    signInAt('cafe');
    const user = useAuthStore.getState().user!;
    useAuthStore.setState({
      user: { ...user, memberships: [{ ...user.memberships[0]!, ...membership }] },
    });
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
  };

  it('appears for staff while the store lets them, and swaps the board for the stock list', () => {
    renderBoard({ staffCanEditStock: true });
    expect(screen.queryByText('Stock list of id-cafe')).not.toBeInTheDocument();
    act(() => screen.getByRole('button', { name: 'Stock' }).click());
    expect(screen.getByText('Stock list of id-cafe')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stock' })).toHaveAttribute('aria-pressed', 'true');
    act(() => screen.getByRole('button', { name: 'Orders' }).click());
    expect(screen.queryByText('Stock list of id-cafe')).not.toBeInTheDocument();
  });

  it('is not offered to staff where the store turned it off', () => {
    renderBoard({ staffCanEditStock: false });
    expect(screen.queryByRole('button', { name: 'Stock' })).not.toBeInTheDocument();
  });

  it('stays for a manager whatever the setting', () => {
    renderBoard({ role: 'MANAGER', staffCanEditStock: false });
    expect(screen.getByRole('button', { name: 'Stock' })).toBeInTheDocument();
  });
});

describe("a brand owner on a branch's board (no membership)", () => {
  function signInAsOwner() {
    signInAt();
    const user = useAuthStore.getState().user!;
    useAuthStore.setState({
      user: { ...user, ownedBrands: [{ id: 'b1', name: 'Brew', slug: 'brew' }] },
    });
    myBrands.data = [
      {
        id: 'b1',
        name: 'Brew',
        slug: 'brew',
        template: { id: 'id-tpl', slug: 'brew-template', name: 'Brew' },
        stores: [{ id: 'id-north', slug: 'north', name: 'Brew North' }],
      },
    ];
  }
  const at = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/staff/:storeSlug"
            element={
              <RequireMembership>
                <StaffDashboardPage />
              </RequireMembership>
            }
          />
          <Route path="/staff/:storeSlug/manage/:tab" element={<p>manage</p>} />
          <Route path="/" element={<p>home</p>} />
        </Routes>
      </MemoryRouter>,
    );

  it('opens the board of their own branch, with its stock view', () => {
    signInAsOwner();
    at('/staff/north');
    expect(ordersFor).toHaveBeenLastCalledWith({ audience: 'staff', storeId: 'id-north' });
    expect(screen.getByRole('button', { name: /stock/i })).toBeInTheDocument();
  });

  it('keeps the stock view when they also hold a STAFF membership with stock editing off', () => {
    signInAsOwner();
    const user = useAuthStore.getState().user!;
    useAuthStore.setState({
      user: {
        ...user,
        memberships: [{ ...member('north'), storeId: 'id-north', staffCanEditStock: false }],
      },
    });
    at('/staff/north');
    expect(screen.getByRole('button', { name: /stock/i })).toBeInTheDocument();
  });

  it('is sent home from a store that is not one of their branches, and to Manage from their template (no kitchen)', () => {
    signInAsOwner();
    const { unmount } = at('/staff/elsewhere');
    expect(screen.getByText('home')).toBeInTheDocument();
    unmount();
    at('/staff/brew-template');
    expect(screen.getByText('manage')).toBeInTheDocument();
  });
});

describe('an admin on a board (no store role)', () => {
  it('is sent to Manage, and an admin who also owns the branch keeps the board', () => {
    signInAt();
    const base = useAuthStore.getState().user!;
    useAuthStore.setState({ user: { ...base, role: 'ADMIN' } });
    myBrands.data = null;
    const at = () =>
      render(
        <MemoryRouter initialEntries={['/staff/north']}>
          <Routes>
            <Route
              path="/staff/:storeSlug"
              element={
                <RequireMembership>
                  <StaffDashboardPage />
                </RequireMembership>
              }
            />
            <Route path="/staff/:storeSlug/manage/:tab" element={<p>manage</p>} />
            <Route path="/" element={<p>home</p>} />
          </Routes>
        </MemoryRouter>,
      );
    const { unmount } = at();
    expect(screen.getByText('manage')).toBeInTheDocument();
    unmount();
    useAuthStore.setState({ user: { ...base, role: 'ADMIN', memberships: [member('north')] } });
    at();
    expect(screen.queryByText('manage')).toBeNull();
    expect(ordersFor).toHaveBeenLastCalledWith({ audience: 'staff', storeId: 'id-north' });
  });

  it('an admin who owns a brand but not this branch is sent to Manage; owning it keeps the board', () => {
    signInAt();
    const base = useAuthStore.getState().user!;
    useAuthStore.setState({
      user: { ...base, role: 'ADMIN', ownedBrands: [{ id: 'b1', name: 'Brew', slug: 'brew' }] },
    });
    const brand = (slug: string) => [
      {
        id: 'b1',
        name: 'Brew',
        slug: 'brew',
        template: { id: 'id-tpl', slug: 'brew-template', name: 'Brew' },
        stores: [{ id: `id-${slug}`, slug, name: `Brew ${slug}` }],
      },
    ];
    const at = () =>
      render(
        <MemoryRouter initialEntries={['/staff/north']}>
          <Routes>
            <Route
              path="/staff/:storeSlug"
              element={
                <RequireMembership>
                  <StaffDashboardPage />
                </RequireMembership>
              }
            />
            <Route path="/staff/:storeSlug/manage/:tab" element={<p>manage</p>} />
            <Route path="/" element={<p>home</p>} />
          </Routes>
        </MemoryRouter>,
      );
    myBrands.data = brand('south');
    const { unmount } = at();
    expect(screen.getByText('manage')).toBeInTheDocument();
    unmount();
    myBrands.data = brand('north');
    at();
    expect(screen.queryByText('manage')).toBeNull();
    expect(ordersFor).toHaveBeenLastCalledWith({ audience: 'staff', storeId: 'id-north' });
  });
});

describe('the pickup check', () => {
  it('shows a loading state while the verifier chunk loads', async () => {
    signInAt('cafe');
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
    act(() => screen.getByRole('button', { name: 'Hand over' }).click());
    expect(await screen.findByRole('status')).toHaveTextContent('Opening the pickup check');
  });
});

describe('a failed status change', () => {
  // CodeRabbit on #260: the board kept the sentence in the language it failed in, so a switch left it behind.
  it("keeps the server's sentence as written, whichever language it failed in, for the card to translate", async () => {
    expect(await loadCatalog('hi')).toBe(true);
    command.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Order not found.'));
    signInAt('cafe');
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <LangContext.Provider value="hi">
          <Routes>
            <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
          </Routes>
        </LangContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await vi.waitFor(() =>
      expect(JSON.parse(screen.getByTestId('action-errors').textContent ?? '{}')).toEqual({
        o1: 'Order not found.',
      }),
    );
  });
});

describe("a store's cancel", () => {
  it("sends the sheet's reason and note to the cancel command", async () => {
    board.orders = [{ id: 'o1', status: 'PLACED', store: { id: 's1' } }] as never[];
    command.mockReset().mockResolvedValue({ id: 'o1', status: 'CANCELLED' });
    signInAt('cafe');
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Cancel with a reason' })),
    );
    expect(command).toHaveBeenCalledExactlyOnceWith('id-cafe', 'o1', 'cancel', {
      reason: 'TOO_BUSY',
      note: 'back at 5',
    });
    board.orders = [];
  });
});

describe('rejecting an order and marking its items sold out', () => {
  it('raises a page notice that a poll does not clear and Dismiss removes, when the stock call fails', async () => {
    const rejected = {
      id: 'o1',
      orderNumber: 7,
      pickup: { token: 'A-017' },
      status: 'REJECTED',
      items: [{ menuItemId: 'm1' }],
    };
    rejectCall.mockResolvedValue(rejected);
    soldOutCall.mockRejectedValue(new ApiError(500, 'INTERNAL', 'Boom.'));
    board.mutate.mockClear();
    signInAt('cafe');
    const ui = (
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(ui);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const notice = await screen.findByText(
      "Order A-017 rejected, but the items weren't marked sold out.",
    );
    expect(notice.closest('[role="status"]')).not.toBeNull();
    // Not on the card: the rejected card moves to the Done lane.
    expect(JSON.parse(screen.getByTestId('action-errors').textContent ?? '{}')).toEqual({});
    expect(soldOutCall).toHaveBeenCalledWith('id-cafe', ['m1']);
    const apply = board.mutate.mock.calls[0]![0] as (list: unknown[]) => { status: string }[];
    expect(apply([{ id: 'o1', status: 'AWAITING_ACCEPTANCE' }])[0]!.status).toBe('REJECTED');

    // A later poll re-renders the page; the notice stays.
    rerender(ui);
    expect(screen.getByText(/Order A-017 rejected/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Order A-017 rejected/)).toBeNull();
  });
});

describe('starting an order from a batch (P7-B.8)', () => {
  afterEach(() => {
    board.orders = [];
    vi.useRealTimers();
  });

  const start = async (prep: unknown) => {
    vi.useFakeTimers();
    board.mutate.mockClear();
    board.retry.mockClear();
    board.orders = [{ id: 'o1', status: 'PLACED', store: { id: 's1' }, prep }] as never[];
    command.mockResolvedValueOnce({ id: 'o1', status: 'PREPARING' });
    signInAt('cafe');
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start' })));
    return board.mutate.mock.calls[0]?.[0](board.orders) as unknown;
  };

  it('keeps its slot while it fades, then reloads the line its neighbours are counted in', async () => {
    const batch = { kind: 'ITEM', label: 'Cold Coffee', quantity: 2 };
    expect(await start({ position: 1, batch })).toEqual([
      { id: 'o1', status: 'PREPARING', prep: { position: 1, batch: null } },
    ]);
    expect(board.retry).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(300));
    expect(board.retry).toHaveBeenCalledOnce();
  });

  it('reloads nothing for an order outside the line', async () => {
    await start(null);
    act(() => vi.advanceTimersByTime(300));
    expect(board.retry).not.toHaveBeenCalled();
  });
});

describe('the WhatsApp link', () => {
  const features = settingsRead.current.features;
  afterEach(() => {
    settingsRead.current.features = features;
    chatsRead.data = null;
    chatsRead.enabled = [];
    chatsRead.error = null;
  });
  const renderBoard = () => {
    signInAt('cafe');
    const tree = () => (
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(tree());
    return () => rerender(tree());
  };

  it('asks for the chats only while the store has whatsapp_chat on', () => {
    renderBoard();
    expect(chatsRead.enabled).not.toContain(true);
    settingsRead.current.features = { ...features, whatsapp_chat: true };
    renderBoard();
    expect(chatsRead.enabled).toContain(true);
  });

  it('is absent while the inbox is off', () => {
    settingsRead.current.features = { ...features, whatsapp_chat: true };
    chatsRead.data = { inbox: false, chats: [] };
    renderBoard();
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).not.toBeInTheDocument();
  });

  it('links to the chats page with the count waiting', () => {
    settingsRead.current.features = { ...features, whatsapp_chat: true };
    // Only the chats the staff have count (P16 lists the bot's too).
    chatsRead.data = {
      inbox: true,
      chats: [{ mode: 'STAFF' }, { mode: 'BOT' }, { mode: 'STAFF' }],
    };
    renderBoard();
    expect(screen.getByRole('link', { name: 'WhatsApp (2)' })).toHaveAttribute(
      'href',
      '/staff/cafe/chats',
    );
  });

  it('shows the chats load error with a retry before any answer', () => {
    settingsRead.current.features = { ...features, whatsapp_chat: true };
    chatsRead.error = { message: 'down', isUnreachable: false };
    renderBoard();
    expect(screen.getByText("Can't load the WhatsApp chats")).toBeInTheDocument();
    act(() => screen.getByRole('button', { name: /Retry/ }).click());
    expect(chatsRead.reload).toHaveBeenCalled();
  });
});

describe('StaffDashboardPage arrivals', () => {
  afterEach(() => {
    board.orders = [];
  });

  it('flashes an order that arrived while another page was up', () => {
    signInAt('cafe');
    const open = () =>
      render(
        <MemoryRouter initialEntries={['/staff/cafe']}>
          <Routes>
            <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
          </Routes>
        </MemoryRouter>,
      );
    board.orders = [makeOrder({ id: 'before' })] as never[];
    open().unmount();
    board.orders = [makeOrder({ id: 'before' }), makeOrder({ id: 'while-away' })] as never[];
    open();
    expect(boardProps.fresh).toEqual(['while-away']);
  });
});

describe('StaffDashboardPage pre-orders', () => {
  const order = (id: string, runId: string) =>
    makeOrder({
      id,
      status: 'PLACED',
      preorder: { runId, name: 'Ramen night', pickupFrom: '', pickupUntil: '' },
    });
  const run = (id: string, cutoffAt: number) => ({
    id,
    closed: false,
    cutoffAt: new Date(cutoffAt).toISOString(),
  });
  const open = () => {
    signInAt('cafe');
    render(
      <MemoryRouter initialEntries={['/staff/cafe']}>
        <Routes>
          <Route path="/staff/:storeSlug" element={<StaffDashboardPage />} />
        </Routes>
      </MemoryRouter>,
    );
  };
  const ids = (orders: { id: string }[] | null | undefined) => orders?.map((o) => o.id);

  beforeEach(() => {
    board.orders = [order('past', 'r1'), order('ahead', 'r2')] as never[];
    runsRead.data = [run('r1', Date.now() - 120_000), run('r2', Date.now() + 3_600_000)];
    runsRead.error = null;
    settingsRead.current = { ...settingsRead.current, features: { order_windows: true } };
  });
  afterEach(() => {
    board.orders = [];
    runsRead.data = null;
    runsRead.error = null;
    settingsRead.current = { ...settingsRead.current, features: { pickup_qr: true } };
  });

  it('takes the server word on a cutoff while the runs are being read', () => {
    open();
    expect(ids(boardProps.orders)).toEqual([]);
    expect(ids(boardProps.preorders?.waiting)).toEqual(['past', 'ahead']);
  });

  it('moves a run past its cutoff into the live lanes once the reads fail', () => {
    runsRead.error = new ApiError(0, 'UNKNOWN', 'offline');
    open();
    expect(ids(boardProps.orders)).toEqual(['past']);
    expect(ids(boardProps.preorders?.waiting)).toEqual(['ahead']);
  });

  // The waiting list and the live lanes open the same sheet: only a waiting order loses its step forward.
  it("offers no step forward in a waiting pre-order's sheet, and one for a live order", async () => {
    runsRead.error = new ApiError(0, 'UNKNOWN', 'offline');
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Open ahead' }));
    const waiting = await screen.findByRole('dialog');
    expect(within(waiting).getByRole('button', { name: 'Cancel order' })).toBeInTheDocument();
    expect(within(waiting).queryByRole('button', { name: 'Start Preparing' })).toBeNull();
    fireEvent.click(within(waiting).getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open past' }));
    const live = await screen.findByRole('dialog');
    expect(within(live).getByRole('button', { name: 'Start Preparing' })).toBeInTheDocument();
  });

  it('keeps every order live with pre-orders off, whatever an earlier read left', () => {
    settingsRead.current = { ...settingsRead.current, features: {} };
    open();
    expect(ids(boardProps.orders)).toEqual(['past', 'ahead']);
    expect(boardProps.preorders).toBeUndefined();
  });
});
