import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BannerSlide, StoreSummary, User } from '../types/api';

const summary = (id: string, name: string, area: string | null): StoreSummary => ({
  id,
  slug: id,
  name,
  tagline: '',
  imageUrl: null,
  area,
  brand: { id: 'b', name: 'B', slug: 'b' },
  isOpen: true,
  openState: 'OPEN',
  nextChangeAt: null,
  openLabel: null,
  rating: null,
  tags: [],
  location: null,
  popularity: 0,
});
const state = vi.hoisted(() => ({
  stores: null as StoreSummary[] | null,
  banner: undefined as BannerSlide[] | undefined,
  isLoading: false,
  error: null as null | { message: string; isUnreachable: boolean },
  retry: () => {},
  updatedAt: null as number | null,
}));
vi.mock('../features/stores/useStores', () => ({ useStores: () => state }));
const flags = vi.hoisted(() => ({ discovery: true }));
vi.mock('../features/config/useConfig', () => ({
  useConfig: () => ({
    features: { discovery: flags.discovery },
    discovery: { tags: [{ id: 'thali', label: 'Thali' }] },
  }),
}));
const { StoreListPage } = await import('./StoreList');
const { useAuthStore } = await import('../features/auth/authStore');

const renderHome = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<StoreListPage />} />
        <Route path="/s/:slug" element={<p>Store page</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('StoreListPage', () => {
  beforeEach(() => {
    state.stores = null;
    state.banner = undefined;
    state.isLoading = false;
    state.error = null;
    state.retry = vi.fn();
    state.updatedAt = 1;
    flags.discovery = true;
    useAuthStore.setState({ user: null });
    sessionStorage.clear();
  });

  it('lists the stores grouped by area', () => {
    state.stores = [summary('a', 'Alpha', 'North'), summary('b', 'Beta', 'South')];
    renderHome();
    expect(screen.getByRole('heading', { name: 'North' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'South' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Alpha/ })).toHaveAttribute('href', '/s/a');
    expect(screen.getByRole('link', { name: /Beta/ })).toHaveAttribute('href', '/s/b');
  });

  it("shows the platform's notices over the list, and nothing without them", () => {
    state.stores = [summary('a', 'Alpha', 'North'), summary('b', 'Beta', 'South')];
    const { unmount } = renderHome();
    expect(screen.queryByRole('region', { name: "What's on" })).not.toBeInTheDocument();
    unmount();
    Element.prototype.scrollTo = vi.fn();
    state.banner = [
      {
        id: 'n1',
        kind: 'ANNOUNCEMENT',
        title: 'Exams week: cafés close at 6',
        body: null,
        imageUrl: null,
        menuItemId: null,
        orderWindowRunId: null,
      },
    ];
    renderHome();
    expect(screen.getByText('Exams week: cafés close at 6')).toBeInTheDocument();
  });

  it('goes straight to the store when only one is active', () => {
    state.stores = [summary('a', 'Alpha', null)];
    renderHome();
    expect(screen.getByText('Store page')).toBeInTheDocument();
  });

  it('stays on a single store when a platform notice is up, so it is seen', () => {
    state.stores = [summary('a', 'Alpha', null)];
    state.banner = [
      {
        id: 'n1',
        kind: 'ANNOUNCEMENT',
        title: 'Exams week',
        body: null,
        imageUrl: null,
        menuItemId: null,
        orderWindowRunId: null,
      },
    ];
    Element.prototype.scrollTo = vi.fn();
    renderHome();
    expect(screen.queryByText('Store page')).toBeNull();
    expect(screen.getByText('Exams week')).toBeInTheDocument();
  });

  it('stays on a saved single store until a fresh answer, so the refresh is not dropped', () => {
    state.stores = [summary('a', 'Alpha', null)];
    state.updatedAt = null;
    renderHome();
    expect(screen.queryByText('Store page')).toBeNull();
    expect(screen.getByRole('link', { name: /Alpha/ })).toBeInTheDocument();
  });

  it('offers a retry when the saved list is empty and the refresh failed', () => {
    state.stores = [];
    state.error = { message: 'offline', isUnreachable: true };
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it('shows a loading state', () => {
    state.isLoading = true;
    renderHome();
    expect(screen.getByLabelText('Loading stores')).toBeInTheDocument();
  });

  it('says so when no store is open for ordering', () => {
    state.stores = [];
    renderHome();
    expect(screen.getByText('No stores are open for ordering.')).toBeInTheDocument();
  });

  it('shows the error with a retry when nothing is saved', () => {
    state.error = { message: 'offline', isUnreachable: true };
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it('keeps the saved list and offers a retry when the refresh failed', () => {
    state.stores = [summary('a', 'Alpha', 'N'), summary('b', 'Beta', 'N')];
    state.error = { message: 'offline', isUnreachable: true };
    renderHome();
    expect(screen.getByText('Showing saved stores')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Alpha/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  const six = () =>
    ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'].map((name) => ({
      ...summary(name.toLowerCase(), name, 'North'),
      tags: name === 'Beta' ? ['thali', 'unknown'] : [],
    }));
  const box = () => screen.queryByRole('searchbox', { name: 'Search restaurants' });
  const type = (value: string) => fireEvent.change(box()!, { target: { value } });

  it('has no search with five stores, or with discovery off', () => {
    state.stores = six().slice(1);
    const { unmount } = renderHome();
    expect(box()).toBeNull();
    unmount();
    state.stores = six();
    flags.discovery = false;
    renderHome();
    expect(box()).toBeNull();
    expect(screen.queryByText('Thali')).toBeNull();
  });

  it('narrows to one flat list as you type, and Clear restores the areas', () => {
    state.stores = six();
    renderHome();
    type('thali');
    expect(
      screen.getAllByRole('link', { name: /Alpha|Beta|Gamma|Delta|Epsilon|Zeta/ }),
    ).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'North' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('heading', { name: 'North' })).toBeInTheDocument();
    expect(box()).toHaveValue('');
    expect(box()).toHaveFocus();
  });

  it('says when nothing matches, and keeps the query for the visit', () => {
    state.stores = six();
    const { unmount } = renderHome();
    type('dosa');
    expect(screen.getByText("No restaurants match 'dosa'")).toBeInTheDocument();
    unmount();
    renderHome();
    expect(box()).toHaveValue('dosa');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('link', { name: /Alpha/ })).toBeInTheDocument();
  });

  it("drops the open page's search when another account takes over, not on a profile update", () => {
    state.stores = six();
    const signedIn = (id: string) => act(() => useAuthStore.setState({ user: { id } as User }));
    signedIn('u1');
    renderHome();
    type('dosa');
    signedIn('u1');
    expect(box()).toHaveValue('dosa');
    signedIn('u2');
    expect(box()).toHaveValue('');
    expect(screen.getByRole('link', { name: /Alpha/ })).toBeInTheDocument();
  });
});
