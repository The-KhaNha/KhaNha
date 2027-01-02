import { STANDARD_POLICY } from '../test/fixtures';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Store } from '../types/api';

// jsdom has neither; StoreCard's layout uses them.
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', NoopObserver);
vi.stubGlobal('IntersectionObserver', NoopObserver);

const store: Store = {
  allowOrderNotes: true,
  timezone: 'Asia/Kolkata',
  rating: null,
  id: 's1',
  slug: 'cafe',
  brand: { id: 'b1', name: 'Cafe', slug: 'cafe' },
  area: null,
  address: null,
  name: 'Campus Cafe',
  tagline: 'Coffee',
  description: '',
  imageUrl: null,
  isOpen: true,
  openState: 'OPEN',
  nextChangeAt: null,
  openLabel: null,
  prepTimeMinMinutes: 10,
  prepTimeMaxMinutes: 15,
  etaMinutes: { low: 10, high: 15 },
  pickupWindowMinutes: 30,
  cancellationPolicy: STANDARD_POLICY,
  whatsapp: null,
};
const state = vi.hoisted(() => ({
  error: null as null | { message: string; isUnreachable: boolean },
  retry: () => {},
}));
vi.mock('../features/stores/useStores', () => ({
  useStoreByRef: () => ({ store, isLoading: false, error: state.error, retry: state.retry }),
}));
vi.mock('../features/reviews/StoreReviews', () => ({ StoreReviews: () => <p>review list</p> }));
const { HomePage } = await import('./Home');

const renderHome = () =>
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );

describe('HomePage with a saved shop', () => {
  beforeEach(() => {
    state.error = null;
    state.retry = vi.fn();
  });

  it('shows the saved shop with no notice when the refresh succeeded', () => {
    renderHome();
    expect(screen.getByText('Campus Cafe')).toBeInTheDocument();
    expect(screen.queryByText('Showing saved shop details')).not.toBeInTheDocument();
  });

  it('keeps the saved shop and shows a retry notice when the refresh failed', () => {
    state.error = { message: 'offline', isUnreachable: true };
    renderHome();
    expect(screen.getByText('Campus Cafe')).toBeInTheDocument();
    expect(screen.getByText('Showing saved shop details')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  // Customers pay online at checkout (P5): a page that says "pay when you collect" sends them to the counter with
  // money staff will not take, the same wording trap CheckoutPage's payment-wording test guards.
  it('says the food is paid online, never at collection or the counter', () => {
    renderHome();
    expect(screen.getByText(/pay online/i)).toBeInTheDocument();
    expect(screen.queryByText(/when you collect|at the counter/i)).not.toBeInTheDocument();
  });
});

describe('HomePage reviews', () => {
  it('lists them only where the café has stars', () => {
    const view = renderHome();
    expect(screen.queryByText('review list')).not.toBeInTheDocument();
    view.unmount();
    store.rating = { value: 4.3, count: 12 };
    renderHome();
    expect(screen.getByText('review list')).toBeInTheDocument();
    store.rating = null;
  });
});
