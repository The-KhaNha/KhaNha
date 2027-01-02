import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrandsRead } from '../features/manage/useStoreEntries';
import type {
  ManageStoreResponse,
  ManagedStore,
  MyBrand,
  Store,
  StoreSummary,
  User,
} from '../types/api';

const summary = (id: string, brandId = 'b1'): StoreSummary => ({
  id,
  slug: id,
  name: `Store ${id}`,
  tagline: '',
  imageUrl: null,
  area: null,
  brand: { id: brandId, name: 'B', slug: brandId },
  isOpen: true,
  openState: 'OPEN',
  nextChangeAt: null,
  openLabel: null,
  rating: null,
  tags: [],
  location: null,
  popularity: 0,
});
const user = (over: Partial<User>): User => ({
  id: 'u',
  name: 'U',
  email: 'u@x.test',
  emailVerified: true,
  phone: null,
  role: 'CUSTOMER',
  createdAt: '',
  memberships: [],
  ownedBrands: [],
  ...over,
});
const state = vi.hoisted(() => ({
  token: 't' as string | null,
  user: null as User | null,
  stores: [] as StoreSummary[],
  store: null as Store | null,
  storeError: null as null | { status: number; message: string; isUnreachable: boolean },
  storesError: null as null | { message: string; isUnreachable: boolean },
  updatedAt: 1 as number | null,
  brands: null as MyBrand[] | null,
  brandsError: null as null | { message: string; isUnreachable: boolean },
  managed: {} as Record<string, ManageStoreResponse>,
  managedError: null as null | { status: number; message: string; isUnreachable: boolean },
}));
const managedStore = (id: string, over: Partial<ManagedStore> = {}): ManagedStore => ({
  id,
  slug: id,
  name: `Store ${id}`,
  status: 'ACTIVE',
  isTemplate: false,
  area: null,
  address: null,
  contactPhone: null,
  supportWhatsappNumber: null,
  whatsappNumber: null,
  whatsappChatUrl: null,
  tagline: '',
  description: '',
  imageUrl: null,
  createdAt: '',
  tags: [],
  location: null,
  ...over,
});
const brand = { id: 'b1', name: 'Brew', slug: 'b1', status: 'ACTIVE' as const };
const manage = (
  id: string,
  over: Partial<ManagedStore> = {},
  missing: ManageStoreResponse['missing'] = [],
) => {
  state.managed[id] = { store: managedStore(id, over), brand, missing };
};
vi.mock('../features/manage/useManage', async (actual) => ({
  ...(await actual<typeof import('../features/manage/useManage')>()),
  useMyBrands: (enabled: boolean) => (
    brandsAsked(enabled),
    {
      data: enabled ? state.brands : null,
      isLoading: false,
      error: enabled ? state.brandsError : null,
      reload: () => {},
    }
  ),
  useManagedStore: (id: string | null) => ({
    data: id ? (state.managed[id] ?? null) : null,
    isLoading: false,
    error: id ? state.managedError : null,
    reload: () => {},
  }),
}));
vi.mock('../features/auth/authStore', () => ({
  useAuthStore: (select: (s: typeof state) => unknown) => select(state),
}));
const storesAsked = vi.hoisted(() => vi.fn());
const brandsAsked = vi.hoisted(() => vi.fn());
vi.mock('../features/stores/useStores', () => ({
  useStores: (enabled = true) => ({
    stores: (storesAsked(enabled), state.stores),
    isLoading: false,
    error: state.storesError,
    retry: () => {},
    updatedAt: state.updatedAt,
  }),
  useStoreByRef: () => ({
    store: state.store,
    isLoading: false,
    error: state.storeError,
    retry: () => {},
  }),
}));
// The hours tab loads its week through the services; it is tested in ManageHours.test.tsx.
vi.mock('./ManageComplaints', () => ({ ManageComplaintsTab: () => <p>complaints tab</p> }));
vi.mock('./ManageReviews', () => ({ ManageReviewsTab: () => <p>reviews tab</p> }));
vi.mock('./ManageCosts', () => ({ ManageCostsTab: () => <p>costs tab</p> }));
vi.mock('./ManagePreOrders', () => ({ ManagePreOrdersTab: () => <p>pre-orders tab</p> }));
vi.mock('../services/stores', () => ({ fetchStoreHours: () => new Promise(() => {}) }));
const publishStore = vi.hoisted(() => vi.fn());
const archiveStore = vi.hoisted(() => vi.fn());
vi.mock('../services/manageStores', async (actual) => ({
  ...(await actual<typeof import('../services/manageStores')>()),
  publishStore,
  archiveStore,
}));
const dropped = vi.hoisted(() => vi.fn());
vi.mock('../lib/useResource', async (actual) => ({
  ...(await actual<typeof import('../lib/useResource')>()),
  dropPersisted: dropped,
}));
const { StaffStoresPage } = await import('./Manage');
const { ManageStorePage } = await import('./ManageStore');
const { StaffShellNav } = await import('../features/manage/StaffShellNav');
// What a page passes the nav: its own read of the owner's brands.
const brandsRead = (): BrandsRead => ({
  data: state.brands,
  isLoading: false,
  error: null,
  updatedAt: null,
  reload: () => {},
  mutate: () => {},
});
const { RequireAuth } = await import('../features/auth/RequireAuth');

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/staff"
          element={
            <RequireAuth>
              <StaffStoresPage />
            </RequireAuth>
          }
        />
        <Route
          path="/staff/:storeSlug/manage/*"
          element={
            <RequireAuth>
              <ManageStorePage />
            </RequireAuth>
          }
        />
        <Route path="/staff/:storeSlug" element={<p>Board page</p>} />
        <Route path="/login" element={<p>Sign in page</p>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  state.token = 't';
  state.user = null;
  state.stores = [];
  state.store = null;
  state.storeError = null;
  state.storesError = null;
  state.updatedAt = 1;
  state.brands = null;
  state.brandsError = null;
  state.managed = {};
  state.managedError = null;
});
const owner = () => user({ ownedBrands: [brand] });

describe('/staff selector', () => {
  it('lists deleted branches apart, never as cards, and offers "Delete chain" once every branch is deleted', () => {
    state.user = owner();
    state.brands = [
      {
        ...brand,
        template: null,
        stores: [managedStore('x', { status: 'ARCHIVED' }), managedStore('d', { status: 'DRAFT' })],
      },
    ];
    const first = renderAt('/staff');
    expect(screen.getByRole('heading', { name: 'Deleted branches' })).toBeInTheDocument();
    expect(screen.getByText('Store x')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Store x/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete chain' })).toBeDisabled();
    expect(screen.getByText('Delete every branch first to delete the chain.')).toBeInTheDocument();
    first.unmount();

    state.brands = [
      { ...brand, template: null, stores: [managedStore('x', { status: 'ARCHIVED' })] },
    ];
    renderAt('/staff');
    fireEvent.click(screen.getByRole('button', { name: 'Delete chain' }));
    expect(screen.getByRole('heading', { name: 'Delete this chain?' })).toBeInTheDocument();
  });

  it('shows a deleted chain read-only: no branch to open, nothing to delete', () => {
    state.user = owner();
    state.brands = [
      {
        ...brand,
        status: 'ARCHIVED',
        template: managedStore('t', { isTemplate: true, status: 'ARCHIVED' }),
        stores: [managedStore('x', { status: 'ARCHIVED' })],
      },
    ];
    renderAt('/staff');
    expect(
      screen.getByText('This chain was deleted. Its order and payment records are kept.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open a branch' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete chain' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Brew/ })).toBeNull();
  });

  it('sends a signed-out visitor to sign in', () => {
    state.token = null;
    renderAt('/staff');
    expect(screen.getByText('Sign in page')).toBeInTheDocument();
  });

  it("keeps an admin's saved list on a failed refresh, says so and offers a retry", () => {
    state.user = user({ role: 'ADMIN' });
    state.stores = [summary('a'), summary('b')];
    state.storesError = { message: 'offline', isUnreachable: true };
    state.updatedAt = null;
    renderAt('/staff');
    expect(screen.getByText('Showing saved stores')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Store a/ })).toBeInTheDocument();
  });

  it("lists the owner's template first, then every branch at any status, and offers to open one", () => {
    state.user = owner();
    state.brands = [
      {
        ...brand,
        template: managedStore('t', { isTemplate: true, status: 'DRAFT' }),
        stores: [managedStore('a'), managedStore('d', { status: 'DRAFT' })],
      },
    ];
    state.stores = [summary('a'), summary('c', 'b2')];
    renderAt('/staff');
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/staff/t/manage/menu',
      '/staff/a',
      '/staff/a/manage/hours',
      '/staff/d',
      '/staff/d/manage/hours',
    ]);
    expect(screen.getByText('Brand template')).toBeInTheDocument();
    expect(screen.getByText('Draft: not public yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open a branch' }));
    expect(screen.getByRole('form', { name: 'Open a branch' })).toBeInTheDocument();
  });

  it("says why when the owner's brands fail to load, with a retry", () => {
    state.user = owner();
    state.brandsError = { message: 'Server down', isUnreachable: false };
    renderAt('/staff');
    expect(screen.getByText('Server down')).toBeInTheDocument();
  });

  it('shows the one store a person works at as a card of tiles, with no redirect (Home must show the home)', () => {
    state.user = user({
      memberships: [{ storeId: 'a', storeSlug: 'a', storeName: 'A', role: 'MANAGER' }],
    });
    renderAt('/staff');
    expect(screen.queryByText('Board page')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Orders, A' })).toHaveAttribute('href', '/staff/a');
    expect(screen.getByRole('link', { name: 'Manage, A' })).toHaveAttribute(
      'href',
      '/staff/a/manage/hours',
    );
  });

  it('gives a STAFF member the Orders tile alone', () => {
    state.user = user({
      memberships: [{ storeId: 'a', storeSlug: 'a', storeName: 'A', role: 'STAFF' }],
    });
    renderAt('/staff');
    expect(screen.getByRole('link', { name: 'Orders, A' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Manage/ })).not.toBeInTheDocument();
  });

  it('lists a manager and a staff memberships together, each with its role', () => {
    state.user = user({
      memberships: [
        { storeId: 'a', storeSlug: 'a', storeName: 'A', role: 'MANAGER' },
        { storeId: 'b', storeSlug: 'b', storeName: 'B', role: 'STAFF' },
      ],
    });
    renderAt('/staff');
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/staff/a',
      '/staff/a/manage/hours',
      '/staff/b',
    ]);
    expect(screen.getByText('Manager')).toBeInTheDocument();
    expect(screen.getByText('Staff')).toBeInTheDocument();
  });

  it("groups an admin's public stores under their brand", () => {
    state.user = user({ role: 'ADMIN' });
    state.stores = [summary('a'), summary('b', 'b2')];
    renderAt('/staff');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'B' })).toBeInTheDocument();
  });

  it('says so when the account is on no team', () => {
    state.user = user({});
    renderAt('/staff');
    expect(screen.getByText("You are not on a store's team.")).toBeInTheDocument();
  });

  it('asks for the public store list only for an admin', () => {
    for (const [who, asked] of [
      [user({}), false],
      [owner(), false],
      [user({ role: 'ADMIN' }), true],
    ] as const) {
      storesAsked.mockClear();
      state.user = who;
      const { unmount } = renderAt('/staff');
      expect(storesAsked, who.role).toHaveBeenCalledWith(asked);
      expect(storesAsked, who.role).not.toHaveBeenCalledWith(!asked);
      unmount();
    }
  });

  it('shows an admin every active store', () => {
    state.user = user({ role: 'ADMIN' });
    state.stores = [summary('a'), summary('b', 'b2')];
    renderAt('/staff');
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });
});

describe('/staff/:storeSlug/manage shell', () => {
  it('shows the tabs as links, Hours first', () => {
    state.user = user({
      memberships: [{ storeId: 'a', storeSlug: 'a', storeName: 'A', role: 'MANAGER' }],
    });
    manage('a');
    renderAt('/staff/a/manage');
    const nav = screen.getByRole('navigation', { name: 'Manage' });
    for (const tab of ['hours', 'settings', 'team'])
      expect(nav.querySelector(`a[href="/staff/a/manage/${tab}"]`)).not.toBeNull();
    expect(screen.getByLabelText('Loading the hours')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hours' })).toHaveAttribute('aria-current', 'page');
  });

  it.each([
    ['a live store links to its customer page in a new tab', {}, true],
    ['a draft store does not: its page is not public yet', { status: 'DRAFT' as const }, false],
  ])('%s', (_label, over, shown) => {
    state.user = user({
      memberships: [{ storeId: 'a', storeSlug: 'a', storeName: 'A', role: 'MANAGER' }],
    });
    manage('a', over);
    renderAt('/staff/a/manage');
    const link = screen.queryByRole('link', { name: /View store page/ });
    if (!shown) return expect(link).toBeNull();
    expect(link).toHaveAttribute('href', expect.stringMatching(/\/s\/a$/));
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('keeps the saved store on a failed refresh and says so', () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('a')] }];
    manage('a');
    state.managedError = { status: 0, message: 'offline', isUnreachable: true };
    renderAt('/staff/a/manage');
    expect(screen.getByText('Showing the saved store')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Manage' })).toBeInTheDocument();
  });

  it('is not found for a store the account does not manage', () => {
    state.user = user({
      memberships: [{ storeId: 'a', storeSlug: 'a', storeName: 'A', role: 'STAFF' }],
    });
    state.store = summary('a') as unknown as Store;
    renderAt('/staff/a/manage/hours');
    expect(screen.getByText('Page not found')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Manage' })).toBeNull();
  });

  it('offers an admin neither the settings nor the team tab (it holds no team power)', () => {
    state.user = user({ role: 'ADMIN' });
    state.store = summary('a') as unknown as Store;
    renderAt('/staff/a/manage/hours');
    const nav = screen.getByRole('navigation', { name: 'Manage' });
    expect(nav.querySelector('a[href="/staff/a/manage/team"]')).toBeNull();
    expect(nav.querySelector('a[href="/staff/a/manage/settings"]')).toBeNull();
    expect(nav.querySelector('a[href="/staff/a/manage/hours"]')).not.toBeNull();
  });

  it('is not found when the store does not exist', () => {
    state.user = user({ role: 'ADMIN' });
    state.storeError = { status: 404, message: 'Not found', isUnreachable: false };
    renderAt('/staff/zzz/manage');
    expect(screen.getByText('Page not found')).toBeInTheDocument();
  });

  it('a new owner (P7.4a) with only the template stays on the list: the template, a hint and Open a branch', () => {
    state.user = owner();
    state.brands = [
      { ...brand, template: managedStore('t', { isTemplate: true, status: 'DRAFT' }), stores: [] },
    ];
    state.stores = [];
    renderAt('/staff');
    expect(screen.getByRole('link', { name: 'Manage, Brew' })).toHaveAttribute(
      'href',
      '/staff/t/manage/menu',
    );
    expect(screen.getByText('Brand template')).toBeInTheDocument();
    expect(screen.getByText(/No branches yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open a branch' })).toBeInTheDocument();
  });

  it('a template has only what branches copy or fall back to: Menu, Costs, Profile and Settings, and no Go live', () => {
    state.user = owner();
    state.brands = [
      { ...brand, template: managedStore('t', { isTemplate: true, status: 'DRAFT' }), stores: [] },
    ];
    manage('t', { isTemplate: true, status: 'DRAFT' }, ['address', 'hours']);
    renderAt('/staff/t/manage/profile');
    const nav = screen.getByRole('navigation', { name: 'Manage' });
    expect([...nav.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Menu',
      'Costs',
      'Profile',
      'Settings',
    ]);
    expect(screen.getByRole('heading', { name: 'Brew: brand template' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Go live' })).toBeNull();
  });

  it('the owner of a DRAFT branch sees Go live; its manager does not', () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('d', { status: 'DRAFT' })] }];
    manage('d', { status: 'DRAFT' }, ['hours']);
    const { unmount } = renderAt('/staff/d/manage/profile');
    expect(screen.getByRole('region', { name: 'Go live' })).toBeInTheDocument();
    unmount();
    state.user = user({
      memberships: [{ storeId: 'd', storeSlug: 'd', storeName: 'D', role: 'MANAGER' }],
    });
    renderAt('/staff/d/manage/profile');
    expect(screen.getByRole('heading', { name: 'Store d' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Go live' })).toBeNull();
  });

  it('an owner and a manager get the Complaints tab (complaints.decide); a template does not', () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('d')] }];
    manage('d');
    const { unmount } = renderAt('/staff/d/manage/complaints');
    expect(screen.getByRole('link', { name: 'Complaints' })).toBeInTheDocument();
    expect(screen.getByText('complaints tab')).toBeInTheDocument();
    unmount();
    state.brands = [];
    state.user = user({
      memberships: [{ storeId: 'd', storeSlug: 'd', storeName: 'D', role: 'MANAGER' }],
    });
    renderAt('/staff/d/manage/complaints');
    expect(screen.getByRole('link', { name: 'Complaints' })).toBeInTheDocument();
  });

  it('an owner and a manager get the Reviews tab (reviews.manage); staff and an admin do not', () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('d')] }];
    manage('d');
    const first = renderAt('/staff/d/manage/reviews');
    expect(screen.getByRole('link', { name: 'Reviews' })).toBeInTheDocument();
    expect(screen.getByText('reviews tab')).toBeInTheDocument();
    first.unmount();
    state.brands = [];
    state.user = user({
      memberships: [{ storeId: 'd', storeSlug: 'd', storeName: 'D', role: 'MANAGER' }],
    });
    const second = renderAt('/staff/d/manage/reviews');
    expect(screen.getByText('reviews tab')).toBeInTheDocument();
    second.unmount();
    state.user = user({
      memberships: [{ storeId: 'd', storeSlug: 'd', storeName: 'D', role: 'STAFF' }],
    });
    const third = renderAt('/staff/d/manage/reviews');
    expect(screen.queryByRole('link', { name: 'Reviews' })).toBeNull();
    expect(screen.queryByText('reviews tab')).toBeNull();
    third.unmount();
    // An admin reads the public store (no managed answer): asserted while mounted, past the tab filter.
    state.user = user({ role: 'ADMIN' });
    state.store = summary('d') as unknown as Store;
    const admin = renderAt('/staff/d/manage/reviews');
    expect(screen.getByRole('navigation', { name: 'Manage' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Reviews' })).toBeNull();
    expect(screen.queryByText('reviews tab')).toBeNull();
    admin.unmount();
    state.store = null;
  });

  it('an owner and a manager get the Costs tab (costs.edit); staff and an admin do not', () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('d')] }];
    manage('d');
    const { unmount } = renderAt('/staff/d/manage/costs');
    expect(screen.getByRole('link', { name: 'Costs' })).toBeInTheDocument();
    expect(screen.getByText('costs tab')).toBeInTheDocument();
    unmount();
    state.brands = [];
    // An admin reads the public store (no managed answer): asserted while mounted, past the tab filter.
    state.user = user({ role: 'ADMIN' });
    state.store = summary('d') as unknown as Store;
    const admin = renderAt('/staff/d/manage/costs');
    expect(screen.getByRole('navigation', { name: 'Manage' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Costs' })).toBeNull();
    expect(screen.queryByText('costs tab')).toBeNull();
    admin.unmount();
    state.store = null;
    state.user = user({
      memberships: [{ storeId: 'd', storeSlug: 'd', storeName: 'D', role: 'STAFF' }],
    });
    renderAt('/staff/d/manage/costs');
    expect(screen.queryByRole('link', { name: 'Costs' })).toBeNull();
    expect(screen.queryByText('costs tab')).toBeNull();
  });

  it('an owner and a manager get the Pre-orders tab (preorders.manage); an admin and a template do not', () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('d')] }];
    manage('d');
    const { unmount } = renderAt('/staff/d/manage/pre-orders');
    expect(screen.getByRole('link', { name: 'Pre-orders' })).toBeInTheDocument();
    expect(screen.getByText('pre-orders tab')).toBeInTheDocument();
    unmount();
    state.brands = [];
    state.user = user({ role: 'ADMIN' });
    manage('d');
    renderAt('/staff/d/manage/hours');
    expect(screen.queryByRole('link', { name: 'Pre-orders' })).toBeNull();
  });

  it('offers "Delete this branch" on Profile to the owner of a branch only: never its manager, never the template', () => {
    state.user = owner();
    state.brands = [
      {
        ...brand,
        template: managedStore('t', { isTemplate: true, status: 'DRAFT' }),
        stores: [managedStore('d', { status: 'DRAFT' })],
      },
    ];
    manage('d', { status: 'DRAFT' });
    manage('t', { isTemplate: true, status: 'DRAFT' });
    const first = renderAt('/staff/d/manage/profile');
    expect(screen.getByRole('region', { name: 'Delete this branch' })).toBeInTheDocument();
    first.unmount();
    const template = renderAt('/staff/t/manage/profile');
    expect(screen.queryByRole('region', { name: 'Delete this branch' })).toBeNull();
    template.unmount();
    state.brands = [];
    state.user = user({
      memberships: [{ storeId: 'd', storeSlug: 'd', storeName: 'D', role: 'MANAGER' }],
    });
    renderAt('/staff/d/manage/profile');
    expect(screen.getByRole('heading', { name: 'Store d' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Delete this branch' })).toBeNull();
  });

  it("a branch delete drops this browser's saved public copy and goes back to the store list", async () => {
    archiveStore.mockResolvedValue(managedStore('d', { status: 'ARCHIVED' }));
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('d')] }];
    manage('d');
    renderAt('/staff/d/manage/profile');
    const zone = screen.getByRole('region', { name: 'Delete this branch' });
    fireEvent.click(within(zone).getByRole('button', { name: 'Delete branch' }));
    fireEvent.change(screen.getByLabelText('Type Store d to confirm'), {
      target: { value: 'store d' },
    });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete branch' }),
    );
    await waitFor(() => expect(archiveStore).toHaveBeenCalledWith('d', { confirmName: 'Store d' }));
    await waitFor(() => expect(dropped).toHaveBeenCalledWith('store:d'));
    // The saved store list too: its reload dies with the page, and it must not show the deleted branch.
    expect(dropped).toHaveBeenCalledWith('stores');
    expect(await screen.findByRole('region', { name: 'Brew' })).toBeInTheDocument();
  });

  it("a publish drops this browser's saved public copy of the store, so it never shows the old one", async () => {
    publishStore.mockResolvedValue(managedStore('d'));
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('d', { status: 'DRAFT' })] }];
    manage('d', { status: 'DRAFT' }, []);
    renderAt('/staff/d/manage/hours');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(dropped).toHaveBeenCalledWith('store:d'));
  });
});

describe('StaffShellNav', () => {
  const at = (slug: string, active: 'board' | 'manage' = 'board') =>
    render(
      <MemoryRouter initialEntries={['/staff/' + slug]}>
        <Routes>
          <Route
            path="/staff/:storeSlug"
            element={<StaffShellNav slug={slug} active={active} brands={brandsRead()} />}
          />
          <Route path="/staff/:storeSlug/manage" element={<p>Manage page of a store</p>} />
        </Routes>
      </MemoryRouter>,
    );
  const member = (slug: string, role: 'MANAGER' | 'STAFF') => ({
    storeId: slug,
    storeSlug: slug,
    storeName: slug.toUpperCase(),
    role,
  });

  it("reads the owner's brands from its page and never asks for them again", () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('a')] }];
    brandsAsked.mockClear();
    at('a');
    expect(screen.getByRole('link', { name: 'Manage' })).toBeInTheDocument();
    expect(brandsAsked).not.toHaveBeenCalledWith(true);
  });

  it('a STAFF member with one store sees no selector and no tab bar', () => {
    state.user = user({ memberships: [member('a', 'STAFF')] });
    const { container } = at('a');
    expect(container).toBeEmptyDOMElement();
  });

  it('a MANAGER member sees Board and Manage', () => {
    state.user = user({ memberships: [member('a', 'MANAGER')] });
    at('a');
    const nav = screen.getByRole('navigation', { name: 'Staff' });
    expect(within(nav).getByRole('link', { name: 'Board' })).toHaveAttribute('href', '/staff/a');
    expect(within(nav).getByRole('link', { name: 'Manage' })).toHaveAttribute(
      'href',
      // A tab, never a bare /manage: its index redirect would remount the page and read everything twice.
      '/staff/a/manage/hours',
    );
    expect(within(nav).getByRole('link', { name: 'Board' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.queryByRole('button', { name: /^Restaurant/ })).toBeNull();
  });

  it('the owner sees both on a branch and Manage alone on the brand template', () => {
    state.user = owner();
    state.brands = [
      {
        ...brand,
        template: managedStore('t', { isTemplate: true, status: 'DRAFT' }),
        stores: [managedStore('a')],
      },
    ];
    const first = at('a');
    expect(screen.getAllByRole('link').map((l) => l.textContent)).toEqual(['Board', 'Manage']);
    first.unmount();
    at('t');
    expect(screen.queryByRole('link', { name: 'Board' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restaurant Brew' })).toBeInTheDocument();
  });

  it('an admin with no role at the store is offered no Board', () => {
    state.user = user({ role: 'ADMIN' });
    state.stores = [summary('a')];
    at('a');
    expect(screen.queryByRole('link', { name: 'Board' })).toBeNull();
  });

  it('with several stores a selector lists them by brand and switches the store', () => {
    state.user = owner();
    state.brands = [{ ...brand, template: null, stores: [managedStore('a'), managedStore('b')] }];
    at('a');
    const select = screen.getByRole('button', { name: 'Restaurant Store a' });
    fireEvent.click(select);
    expect(screen.getByRole('listbox', { name: 'Restaurant' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Brew' })).getAllByRole('option')).toHaveLength(
      2,
    );
    expect(screen.getByRole('option', { name: 'Store a' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    fireEvent.click(screen.getByRole('option', { name: 'Store b' }));
    expect(screen.queryByText('Manage page of a store')).toBeNull();
  });
});
