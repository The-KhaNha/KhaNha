import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../services/api';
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
const favourites = vi.hoisted(() => ({
  fetchFavouriteStores: vi.fn(),
  addFavouriteStore: vi.fn(),
  removeFavouriteStore: vi.fn(),
}));
vi.mock('../services/favourites', () => favourites);
const flags = vi.hoisted(() => ({ discovery: true }));
vi.mock('../features/config/useConfig', () => ({
  useConfig: () => ({
    features: { discovery: flags.discovery },
    discovery: {
      tags: [{ id: 'thali', label: 'Thali' }],
      radiusKm: 5,
      rankWeights: { distance: 50, rating: 30, popularity: 20 },
    },
  }),
}));
const { StoreListPage } = await import('./StoreList');
const { useAuthStore } = await import('../features/auth/authStore');
const { usePositionStore } = await import('../features/stores/positionStore');

function Where() {
  return <p>sign in {useLocation().search}</p>;
}
const signIn = () => useAuthStore.setState({ user: { id: 'u1' } as User, token: 't' });
const renderHome = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<StoreListPage />} />
        <Route path="/s/:slug" element={<p>Store page</p>} />
        <Route path="/login" element={<Where />} />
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
    useAuthStore.setState({ user: null, token: null });
    localStorage.clear();
    favourites.fetchFavouriteStores
      .mockReset()
      .mockResolvedValue({ storeIds: [], suggestedStoreIds: [] });
    favourites.addFavouriteStore.mockReset().mockResolvedValue(undefined);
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

describe('StoreListPage: My restaurants', () => {
  const five = () => ['a', 'b', 'c', 'd', 'e'].map((id) => summary(id, `Cafe ${id}`, 'North'));
  const mine = () => screen.queryByRole('heading', { name: 'My restaurants' });
  const names = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
  const keeping = (storeIds: string[]) =>
    favourites.fetchFavouriteStores.mockResolvedValue({ storeIds, suggestedStoreIds: [] });

  beforeEach(() => {
    state.stores = five();
    state.isLoading = false;
    state.error = null;
    state.banner = undefined;
    flags.discovery = true;
    sessionStorage.clear();
    localStorage.clear();
    useAuthStore.setState({ user: null, token: null });
    favourites.fetchFavouriteStores.mockReset();
    favourites.addFavouriteStore.mockReset().mockResolvedValue(undefined);
  });

  it('puts three kept stores first, the rest behind "Show all", none twice', async () => {
    signIn();
    keeping(['e', 'd', 'c', 'b', 'gone']);
    renderHome();
    fireEvent.click(await screen.findByRole('button', { name: 'Show all (4)' }));
    expect(names()).toEqual(['Cafe e', 'Cafe d', 'Cafe c', 'Cafe b', 'Cafe a']);
    expect(mine()).toBeInTheDocument();
    expect(localStorage.getItem('khanha_favourite_count')).toBe('4');
  });

  it('holds the section’s space from the remembered count while the list is read', () => {
    signIn();
    localStorage.setItem('khanha_favourite_count', '2');
    favourites.fetchFavouriteStores.mockReturnValue(new Promise(() => {}));
    renderHome();
    const held = screen.getByLabelText('Loading My restaurants');
    expect(held.querySelectorAll('.h-20')).toHaveLength(2);
  });

  it('a heart tap moves the store into the section at once', async () => {
    signIn();
    keeping([]);
    renderHome();
    const add = await screen.findByRole('button', { name: 'Add Cafe c to My restaurants' });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    expect(names()[0]).toBe('Cafe c');
    expect(
      screen.getByRole('button', { name: 'Remove Cafe c from My restaurants' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'My restaurants' })).toBeInTheDocument();
  });

  it('says when My restaurants could not be read, and offers a retry', async () => {
    signIn();
    favourites.fetchFavouriteStores.mockRejectedValueOnce(
      new ApiError(500, 'INTERNAL', 'Try later.'),
    );
    favourites.fetchFavouriteStores.mockResolvedValue({
      storeIds: ['b'],
      suggestedStoreIds: [],
    });
    renderHome();
    expect(await screen.findByText('Unable to load My restaurants.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByRole('heading', { name: 'My restaurants' })).toBeInTheDocument();
    expect(screen.queryByText('Unable to load My restaurants.')).not.toBeInTheDocument();
  });

  it('signed out: no section, and a heart goes to sign-in and back', () => {
    renderHome();
    expect(mine()).toBeNull();
    expect(favourites.fetchFavouriteStores).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add Cafe a to My restaurants' }));
    expect(screen.getByText('sign in ?next=%2F')).toBeInTheDocument();
  });

  it('shows no section and no hearts with discovery off', () => {
    signIn();
    flags.discovery = false;
    localStorage.setItem('khanha_favourite_count', '2');
    renderHome();
    expect(mine()).toBeNull();
    expect(screen.queryByLabelText('Loading My restaurants')).toBeNull();
    expect(screen.queryByRole('button', { name: /My restaurants/ })).toBeNull();
  });
});

describe('StoreListPage: Near you', () => {
  const HERE = { latitude: 12.97, longitude: 77.59 };
  // About 111 m per 0.001 degree of latitude.
  const at = (id: string, name: string, north: number | null, popularity: 0 | 3 = 0) => ({
    ...summary(id, name, 'North'),
    location: north === null ? null : { lat: HERE.latitude + north, lng: HERE.longitude },
    popularity,
  });
  type Answer = (ok: PositionCallback, fail: PositionErrorCallback) => void;
  let answer: Answer;
  const geo = {
    getCurrentPosition: vi.fn((ok: PositionCallback, fail: PositionErrorCallback) =>
      answer(ok, fail),
    ),
  };
  const failWith =
    (code: 1 | 2 | 3): Answer =>
    (_ok, fail) =>
      fail?.({
        code,
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
        message: '',
      } as GeolocationPositionError);

  beforeEach(() => {
    state.stores = [
      at('a', 'Far Cafe', 0.03),
      at('b', 'Near Cafe', 0.004, 3),
      at('c', 'No Pin', null),
      at('d', 'Away', 1),
    ];
    state.updatedAt = 1;
    state.error = null;
    flags.discovery = true;
    useAuthStore.setState({ user: null, token: null });
    favourites.fetchFavouriteStores
      .mockReset()
      .mockResolvedValue({ storeIds: [], suggestedStoreIds: [] });
    usePositionStore.setState({ position: null });
    answer = (ok) => ok({ coords: HERE } as GeolocationPosition);
    geo.getCurrentPosition.mockClear();
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
    localStorage.clear();
    sessionStorage.clear();
  });

  it('asks nothing until the tap, then ranks the cafés in reach with how far, and stores nothing', async () => {
    renderHome();
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.getByText('See what’s near you.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    const section = await screen.findByRole('heading', { name: 'Near you' });
    const list = section.parentElement!;
    expect([...list.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      'Near Cafe',
      'Far Cafe',
    ]);
    expect(screen.getByText('Popular near you · 400 m away')).toBeInTheDocument();
    expect(screen.getByText('3.3 km away')).toBeInTheDocument();
    // The rest keep their areas: no store twice.
    expect(screen.getAllByText('No Pin')).toHaveLength(1);
    expect(screen.getAllByText('Near Cafe')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Use my location' })).not.toBeInTheDocument();
    const saved = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(saved).not.toMatch(/12\.97|77\.59/);
  });

  it('keeps the position for the visit: back on the page, Near you shows without asking again', async () => {
    usePositionStore.setState({ position: { lat: HERE.latitude, lng: HERE.longitude } });
    renderHome();
    expect(screen.getByRole('heading', { name: 'Near you' })).toBeInTheDocument();
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('explains a denial and never asks again by itself', async () => {
    answer = failWith(1);
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(
      await screen.findByText(/allow location for this site in your browser’s settings/),
    ).toBeInTheDocument();
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Near you' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'North' })).toBeInTheDocument();
  });

  it.each([2, 3] as const)(
    'says it could not find you (error %i) and offers Try again',
    async (code) => {
      answer = failWith(code);
      renderHome();
      fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
      expect(await screen.findByText('We couldn’t find where you are.')).toBeInTheDocument();
      answer = (ok) => ok({ coords: HERE } as GeolocationPosition);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('heading', { name: 'Near you' })).toBeInTheDocument();
    },
  );

  it('shows the busy row while asking', () => {
    answer = () => {};
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByRole('button', { name: /Use my location/ })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('says so when no café with a location is in reach', async () => {
    state.stores = [at('d', 'Away', 1), at('c', 'No Pin', null)];
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(
      await screen.findByText('No restaurants with a location within 5 km of you.'),
    ).toBeInTheDocument();
    // The pressed button is gone: focus goes to the message.
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toHaveTextContent('No restaurants with a location');
  });

  it('never says nothing is in reach when the cafés in reach are all kept', async () => {
    signIn();
    favourites.fetchFavouriteStores.mockResolvedValue({
      storeIds: ['a', 'b'],
      suggestedStoreIds: [],
    });
    renderHome();
    expect(await screen.findByRole('heading', { name: 'My restaurants' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Use my location' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/No restaurants with a location within/)).not.toBeInTheDocument();
    // Both are drawn once, in My restaurants, and focus moved off the gone button onto its heading.
    expect(screen.getAllByText('Near Cafe')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'My restaurants' })).toHaveFocus();
  });

  it('moves focus to Near you once located', async () => {
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    const heading = await screen.findByRole('heading', { name: 'Near you' });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('has no row with discovery off, or when no café has a location', () => {
    flags.discovery = false;
    const { unmount } = renderHome();
    expect(screen.queryByRole('button', { name: 'Use my location' })).not.toBeInTheDocument();
    unmount();
    flags.discovery = true;
    state.stores = [at('c', 'No Pin', null), at('e', 'Also none', null)];
    renderHome();
    expect(screen.queryByRole('button', { name: 'Use my location' })).not.toBeInTheDocument();
  });
});
