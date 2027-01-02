import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order, OrderStatus, User } from '../types/api';

const now = new Date().toISOString();
const order = (status: OrderStatus): Order => ({
  preorder: null,
  id: 'o1',
  orderNumber: 1042,
  status,
  paymentStatus: 'PAID',
  total: 240,
  customerName: 'Anishka',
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
  store: { id: 's1', name: 'Campus Cafe', slug: 'campus-cafe' },
  items: [
    {
      note: null,
      id: 'l1',
      menuItemId: 'i1',
      name: 'Cold Coffee',
      unitPrice: 120,
      quantity: 2,
      lineTotal: 240,
    },
  ],
});
const state = vi.hoisted(() => ({
  order: null as Order | null,
  error: null as object | null,
  retry: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock('../features/orders/useOrder', () => ({
  useOrder: () => ({
    order: state.order,
    isLoading: false,
    error: state.error,
    retry: state.retry,
    mutate: state.mutate,
  }),
}));
vi.mock('../features/cart/useReorder', () => ({
  useReorder: () => ({ reorder: () => {}, reorderingId: null }),
}));
vi.mock('../features/checkout/PaymentStep', () => ({
  PaymentStep: ({ onOrder }: { onOrder: (order: { id: string }) => void }) => (
    <button type="button" onClick={() => onOrder({ id: 'o1' })}>
      payment step
    </button>
  ),
}));
vi.mock('../features/complaints/ReportProblem', () => ({
  ReportProblem: () => <p>report a problem</p>,
}));
vi.mock('../features/reviews/ReviewCard', () => ({
  ReviewCard: ({ onSent }: { onSent: (review: object) => void }) => (
    <button type="button" onClick={() => onSent({ id: 'r1' })}>
      rate
    </button>
  ),
}));
const favourites = vi.hoisted(() => ({
  fetchFavouriteStores: vi.fn(),
  addFavouriteStore: vi.fn(),
  removeFavouriteStore: vi.fn(),
}));
vi.mock('../services/favourites', () => favourites);
vi.mock('../features/config/useConfig', async (importOriginal) => {
  const real = await importOriginal<typeof import('../features/config/useConfig')>();
  const { CONFIG_FALLBACK } = await import('../features/config/fallbacks');
  const config = { ...CONFIG_FALLBACK, features: { ...CONFIG_FALLBACK.features, discovery: true } };
  return { ...real, useConfig: () => config };
});
const { OrderPage } = await import('./Order');
const { useAuthStore } = await import('../features/auth/authStore');
const { answeredSuggestions } = await import('../features/stores/favouriteMemory');

const page = () => (
  <MemoryRouter>
    <OrderPage />
  </MemoryRouter>
);
const heroEnters = (container: HTMLElement) =>
  !!container.querySelector('section')?.closest('.animate-scale-in');

describe('OrderPage hero entrance', () => {
  // The hero is the page's largest paint: inside an opacity-0 entrance Chrome counts it only at its next repaint
  // (seconds later, or never), so the status the page opened on shows at once (e2e "largest paint is its hero").
  it('shows the first status without an entrance, and scales in a status a poll brings', () => {
    state.order = order('PLACED');
    const { container, rerender } = render(page());
    expect(heroEnters(container)).toBe(false);
    rerender(page());
    expect(heroEnters(container)).toBe(false);

    state.order = order('PREPARING');
    rerender(page());
    expect(heroEnters(container)).toBe(true);
  });
});

describe('OrderPage refresh that failed', () => {
  afterEach(() => void (state.error = null));

  it('offers a retry on a finished order, which no poll reads again', () => {
    state.error = { status: 503, message: 'x' };
    state.order = order('CANCELLED');
    render(page());
    expect(screen.queryByText(/reconnecting/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it('says it is reconnecting on a live one, which the next poll reads', () => {
    state.error = { status: 503, message: 'x' };
    state.order = order('PLACED');
    render(page());
    expect(screen.getByText(/reconnecting/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('says it is reconnecting on an expired one, which may still be collected late', () => {
    state.error = { status: 503, message: 'x' };
    state.order = order('EXPIRED');
    render(page());
    expect(screen.getByText(/reconnecting/)).toBeInTheDocument();
  });
});

describe('OrderPage cancelled', () => {
  it('announces a cancel that happens while the page is open, not one it opened on', () => {
    state.order = order('CANCELLED');
    const opened = render(page());
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    opened.unmount();

    state.order = order('PLACED');
    const { rerender } = render(page());
    state.order = order('CANCELLED');
    rerender(page());
    expect(screen.getByRole('status')).toHaveTextContent('Order cancelled');
  });
});

describe('OrderPage pickup', () => {
  it('headlines the token before READY, with no card', () => {
    state.order = {
      ...order('PREPARING'),
      pickup: { token: 'A-017', code: null, qrPayload: null },
    };
    render(page());
    expect(screen.getByRole('heading', { name: 'A-017' })).toBeInTheDocument();
    expect(screen.getByText(/Order #1042/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Pickup code')).not.toBeInTheDocument();
  });

  it('shows the pickup card with the code when READY', () => {
    state.order = {
      ...order('READY'),
      pickup: { token: 'A-017', code: '123456', qrPayload: 'fp1:o1:123456' },
    };
    render(page());
    expect(screen.getByLabelText('Pickup code')).toHaveTextContent('12 34 56');
  });

  it('keeps showing the order number for an order placed before tokens', () => {
    state.order = order('PREPARING');
    render(page());
    expect(screen.getByRole('heading', { name: 'Order #1042' })).toBeInTheDocument();
  });

  it("shows a line's note on the receipt, as the customer wrote it", () => {
    const placed = order('PREPARING');
    state.order = { ...placed, items: [{ ...placed.items[0]!, note: 'No onions' }] };
    render(page());
    expect(screen.getByText('No onions')).toBeInTheDocument();
  });
});

describe('OrderPage timeline', () => {
  it("lists the order's events, or its own placed moment once they are gone", () => {
    state.order = {
      ...order('READY'),
      timeline: [
        { type: 'placed', at: now, by: 'you' },
        { type: 'ready', at: now, by: 'store' },
      ],
    } as Order;
    const { unmount } = render(page());
    expect(screen.getByText('Ready for pickup', { selector: 'li span span' })).toBeInTheDocument();
    expect(screen.getByText(/the café/)).toBeInTheDocument();
    unmount();
    state.order = { ...order('PLACED'), timeline: [] } as Order;
    render(page());
    expect(screen.getByRole('heading', { name: 'Timeline' }).nextElementSibling).toHaveTextContent(
      'Placed',
    );
  });

  it('says nothing about who for a system event, and never prints a raw by value', () => {
    state.order = {
      ...order('PLACED'),
      timeline: [
        { type: 'placed', at: now, by: 'system' },
        { type: 'cancelled', at: now, by: 'Asha' },
      ],
    } as Order;
    render(page());
    const list = screen.getByRole('heading', { name: 'Timeline' }).nextElementSibling;
    expect(list?.querySelectorAll('li')[0]).not.toHaveTextContent('·');
    expect(list).not.toHaveTextContent('Asha');
  });

  it('offers to report a problem on a collected order only', () => {
    state.order = order('COLLECTED');
    const view = render(page());
    expect(screen.getByText('report a problem')).toBeInTheDocument();
    view.unmount();
    state.order = order('READY');
    render(page());
    expect(screen.queryByText('report a problem')).toBeNull();
  });
});

describe('OrderPage foot', () => {
  it('says an abandoned checkout was started, never placed', () => {
    state.order = order('ABANDONED');
    const { container } = render(page());
    expect(container.textContent).toContain('Started ');
    expect(container.textContent).not.toContain('Placed ');
  });
});

describe('OrderPage payment step', () => {
  it('offers the payment step while the order waits for payment, and never on a placed one', () => {
    state.order = order('PENDING_PAYMENT');
    const view = render(page());
    expect(screen.getByText('payment step')).toBeInTheDocument();
    view.unmount();
    state.order = order('PLACED');
    render(page());
    expect(screen.queryByText('payment step')).toBeNull();
  });

  // A confirm answers the bare order, with no `cancel`: the page must read the detail at once, or a paid order's
  // Cancel button waits for the next poll and the customer loses part of a short free-cancel window.
  it('shows a confirmed order at once and reads its detail again', () => {
    state.order = order('PENDING_PAYMENT');
    state.retry.mockClear();
    state.mutate.mockClear();
    render(page());
    fireEvent.click(screen.getByText('payment step'));
    expect(state.mutate).toHaveBeenCalledTimes(1);
    expect(state.retry).toHaveBeenCalledTimes(1);
  });
});

describe('OrderPage rating', () => {
  it('offers it on a collected order only; a sent rating shows at once and the order is read again', () => {
    state.order = order('READY');
    const view = render(page());
    expect(screen.queryByText('rate')).toBeNull();
    view.unmount();
    state.order = order('COLLECTED');
    state.retry.mockClear();
    state.mutate.mockClear();
    render(page());
    fireEvent.click(screen.getByText('rate'));
    expect(state.mutate).toHaveBeenCalledTimes(1);
    expect(state.retry).toHaveBeenCalledTimes(1);
  });
});

describe('OrderPage: suggesting My restaurants', () => {
  const question = () => screen.queryByRole('heading', { name: /to My restaurants\?$/ });
  const answer = (storeIds: string[], suggestedStoreIds: string[]) =>
    favourites.fetchFavouriteStores.mockResolvedValue({ storeIds, suggestedStoreIds });
  const read = () => act(() => Promise.resolve());

  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({ user: { id: 'u1' } as User, token: 't' });
    favourites.fetchFavouriteStores.mockReset();
    favourites.addFavouriteStore.mockReset().mockResolvedValue(undefined);
    answer([], ['s1']);
    state.order = order('COLLECTED');
  });
  afterEach(() => useAuthStore.setState({ user: null, token: null }));

  it('asks once: Add keeps the store and it is not asked again', async () => {
    const first = render(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    await read();
    expect(favourites.addFavouriteStore).toHaveBeenCalledWith('s1');
    expect(question()).toBeNull();
    expect(screen.getByText('Campus Cafe added to My restaurants')).toBeInTheDocument();
    first.unmount();
    render(page());
    await read();
    expect(question()).toBeNull();
  });

  it('keeps the card and focus on Add until the server answers, then focuses the confirmation', async () => {
    let refuse = () => {};
    let accept = () => {};
    favourites.addFavouriteStore
      .mockImplementationOnce(
        () => new Promise<void>((_, reject) => (refuse = () => reject(new Error('no')))),
      )
      .mockImplementationOnce(() => new Promise<void>((resolve) => (accept = () => resolve())));
    render(page());
    const add = await screen.findByRole('button', { name: 'Add' });
    add.focus();
    fireEvent.click(add);
    fireEvent.click(add);
    await read();
    expect(add).toHaveFocus();
    expect(add).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled();
    expect(favourites.addFavouriteStore).toHaveBeenCalledTimes(1);
    await act(async () => refuse());
    expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
    expect(add).toHaveFocus();
    fireEvent.click(add);
    await act(async () => accept());
    expect(question()).toBeNull();
    expect(screen.getByText('Campus Cafe added to My restaurants')).toHaveFocus();
  });

  it('writes nothing to this device when the session ended while adding', async () => {
    let accept = () => {};
    favourites.addFavouriteStore.mockImplementation(
      () => new Promise<void>((resolve) => (accept = () => resolve())),
    );
    render(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    act(() => useAuthStore.getState().clearSession());
    await act(async () => accept());
    expect(answeredSuggestions()).toEqual([]);
    expect(screen.queryByText('Campus Cafe added to My restaurants')).toBeNull();
  });

  it('remembers "Not now" for the store on this device', async () => {
    const first = render(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(question()).toBeNull();
    first.unmount();
    render(page());
    await read();
    expect(question()).toBeNull();
    expect(favourites.addFavouriteStore).not.toHaveBeenCalled();
  });

  it('never asks for a store already kept, or one not suggested', async () => {
    answer(['s1'], ['s1']);
    const kept = render(page());
    await read();
    expect(question()).toBeNull();
    kept.unmount();
    answer([], ['s2']);
    render(page());
    await read();
    expect(question()).toBeNull();
  });

  it('reads nothing while the order is still on its way', async () => {
    state.order = order('PREPARING');
    render(page());
    await read();
    expect(favourites.fetchFavouriteStores).not.toHaveBeenCalled();
  });
});
