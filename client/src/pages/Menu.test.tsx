import { STANDARD_POLICY } from '../test/fixtures';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuItem, MenuResponse } from '../types/api';
import { useCartStore } from '../features/cart/cartStore';

// jsdom has neither; the menu's category chips observe layout.
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', NoopObserver);
vi.stubGlobal('IntersectionObserver', NoopObserver);

const menu: MenuResponse = {
  store: {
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
  },
  popular: [],
  categories: [],
};
const state = vi.hoisted(() => ({
  error: null as null | { message: string; isUnreachable: boolean },
  retry: () => {},
}));
vi.mock('../features/stores/useStoreMenu', () => ({
  useStoreMenu: () => ({ menu, isLoading: false, error: state.error, retry: state.retry }),
}));
const usuals = vi.hoisted(() => ({
  list: [] as { menuItemId: string; orderCount: number }[],
  active: false,
  loading: false,
}));
vi.mock('../features/menu/useUsuals', () => ({
  useUsuals: () => ({ usuals: usuals.list, isLoading: usuals.loading, active: usuals.active }),
}));
const { MenuPage } = await import('./Menu');

const renderMenu = () =>
  render(
    <MemoryRouter>
      <MenuPage />
    </MemoryRouter>,
  );

describe('MenuPage with a saved menu', () => {
  beforeEach(() => {
    state.error = null;
    state.retry = vi.fn();
  });

  it('shows the saved menu with no notice when the refresh succeeded', () => {
    renderMenu();
    expect(screen.getByRole('heading', { name: 'Campus Cafe' })).toBeInTheDocument();
    // An empty menu (this one has no items) is an EmptyState, never a blank page under the cover.
    expect(screen.getByText('Nothing on the menu right now.')).toBeInTheDocument();
    expect(screen.queryByText('Showing your saved menu')).not.toBeInTheDocument();
  });

  it('takes a cover that fails to load out, so no broken-image box shows', () => {
    menu.store.imageUrl = '/images/cover.webp';
    const { container } = renderMenu();
    const cover = container.querySelector('img');
    expect(cover).not.toBeNull();
    fireEvent.error(cover!);
    expect(container.querySelector('img')).toBeNull();
    menu.store.imageUrl = null;
  });

  it('keeps the saved menu and shows a retry notice when the refresh failed', () => {
    state.error = { message: 'offline', isUnreachable: true };
    renderMenu();
    expect(screen.getByRole('heading', { name: 'Campus Cafe' })).toBeInTheDocument();
    expect(screen.getByText('Showing your saved menu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalledOnce();
  });
});

describe('MenuPage banner', () => {
  afterEach(() => {
    delete menu.banner;
  });

  it("shows the store's banner over the categories when the API sends one", () => {
    menu.banner = [
      {
        id: 'a1',
        kind: 'SPECIAL',
        title: 'Paneer roll',
        body: 'Today only',
        imageUrl: null,
        menuItemId: null,
        orderWindowRunId: null,
      },
    ];
    renderMenu();
    expect(screen.getByRole('region', { name: "What's on" })).toBeInTheDocument();
    expect(screen.getByText('Paneer roll')).toBeInTheDocument();
  });

  it('draws no banner when the API sends none (the feature is off)', () => {
    renderMenu();
    expect(screen.queryByRole('region', { name: "What's on" })).not.toBeInTheDocument();
  });
});

describe('MenuPage cover', () => {
  afterEach(() => {
    menu.store.imageUrl = null;
  });

  it("shows a media cover's 400px file first (it sharpens in the background, useSharperPhoto)", () => {
    const base = `/media/stores/s1/variants/${'a'.repeat(16)}`;
    menu.store.imageUrl = `${base}-900.webp`;
    const { container } = renderMenu();
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe(`${base}-400.webp`);
    expect(img?.hasAttribute('srcset')).toBe(false);
  });

  it('gives a cover with no variants of its own just its src', () => {
    menu.store.imageUrl = 'https://elsewhere.example/cover.jpg';
    const img = renderMenu().container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://elsewhere.example/cover.jpg');
    expect(img?.hasAttribute('srcset')).toBe(false);
  });
});

describe('MenuPage ?item=', () => {
  const item = {
    preorder: null,
    likedPercent: null,
    id: 'i1',
    category: 'Drinks',
    name: 'Cold coffee',
    description: 'Iced',
    price: 80,
    imageUrl: null,
    imageSrcSet: null,
    modifierGroupIds: [],
    diet: null,
    isAvailable: true,
    isPopular: false,
    sortOrder: 0,
    stockQuantity: null,
  };
  // jsdom has no element scrolling; the category chips scroll the active one into view.
  beforeEach(() => {
    Element.prototype.scrollTo = () => {};
  });
  afterEach(() => {
    menu.categories = [];
  });
  const at = (url: string) =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <MenuPage />
      </MemoryRouter>,
    );

  it("opens the item the WhatsApp bot linked to, and only that link's item", () => {
    menu.categories = [{ name: 'Drinks', items: [item] }];
    at('/s/cafe/menu?item=i1');
    expect(screen.getByRole('dialog')).toHaveTextContent('Cold coffee');
  });

  it('opens a linked item that a refreshed menu gains after the first render', () => {
    menu.categories = [];
    const view = at('/s/cafe/menu?item=i1');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    menu.categories = [{ name: 'Drinks', items: [item] }];
    view.rerender(
      <MemoryRouter initialEntries={['/s/cafe/menu?item=i1']}>
        <MenuPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('Cold coffee');
  });

  it('an unknown item just shows the menu', () => {
    menu.categories = [{ name: 'Drinks', items: [item] }];
    at('/s/cafe/menu?item=nope');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('MenuPage usuals', () => {
  const chai: MenuItem = {
    id: 'm1',
    category: 'Tea',
    name: 'Masala Chai',
    description: '',
    price: 20,
    imageUrl: null,
    diet: null,
    isAvailable: true,
    isPopular: false,
    sortOrder: 0,
    stockQuantity: null,
    preorder: null,
    likedPercent: null,
  };

  beforeEach(() => {
    Element.prototype.scrollTo = () => {};
    state.error = null;
    usuals.active = true;
    usuals.list = [{ menuItemId: chai.id, orderCount: 5 }];
    menu.categories = [{ name: 'Tea', items: [chai] }];
    useCartStore.getState().clear();
  });
  afterEach(() => {
    usuals.list = [];
    usuals.active = false;
    usuals.loading = false;
    menu.popular = [];
    menu.categories = [];
  });

  // One slot, held from the first paint (the user, 25 Dec): the customer's usuals, else Popular in the same place.
  it('shows Popular in the slot when there are no usuals, once', () => {
    usuals.list = [];
    menu.popular = [{ ...chai, isPopular: true }];
    renderMenu();
    expect(screen.getAllByRole('region', { name: 'Popular' })).toHaveLength(1);
    expect(screen.queryByText('Your usuals')).not.toBeInTheDocument();
  });

  it.each([
    ['holds the slot with a skeleton while Popular can fill it', true],
    ['holds nothing where there is no Popular, so an empty answer moves nothing', false],
  ])('%s', (_label, popular) => {
    usuals.loading = true;
    usuals.list = [];
    menu.popular = popular ? [{ ...chai, isPopular: true }] : [];
    const skeletons = () => document.querySelectorAll('[aria-hidden="true"].bg-surface-2').length;
    const { rerender } = renderMenu();
    expect(skeletons() > 0).toBe(popular);
    usuals.loading = false;
    rerender(
      <MemoryRouter>
        <MenuPage />
      </MemoryRouter>,
    );
    expect(skeletons()).toBe(0);
  });

  it('draws the usuals in place of Popular, never both', () => {
    menu.popular = [{ ...chai, isPopular: true }];
    renderMenu();
    expect(screen.getByRole('region', { name: 'Your usuals' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Popular' })).not.toBeInTheDocument();
  });

  it('shows the rail with how often each was ordered, and adds to the cart', () => {
    renderMenu();
    const rail = screen.getByRole('region', { name: 'Your usuals' });
    expect(rail).toHaveTextContent('Ordered 5 times');
    fireEvent.click(within(rail).getByRole('button', { name: /add/i }));
    expect(useCartStore.getState().lines).toMatchObject([{ menuItemId: chai.id, quantity: 1 }]);
  });

  it.each([
    ['Usuals', true],
    ['Popular', false],
  ])('keeps a category named %s apart from the rail of that name', (name, slot) => {
    usuals.active = slot;
    menu.popular = [{ ...chai, isPopular: true }];
    menu.categories = [{ name, items: [chai] }];
    const { container } = renderMenu();
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    // The category's chip is the last of that name; its target is the category's list, not the rail.
    const chip = within(screen.getByRole('group', { name: 'Menu categories' }))
      .getAllByRole('button', { name })
      .at(-1);
    const target = document.getElementById(`section-${chip?.dataset.chip}`);
    expect(target).toBe(screen.getAllByRole('region', { name }).at(-1));
  });

  it.each([
    ['there are none', () => (usuals.list = [])],
    [
      'the item has sold out',
      () => (menu.categories = [{ name: 'Tea', items: [{ ...chai, isAvailable: false }] }]),
    ],
  ])('hides the rail when %s', (_label, set) => {
    set();
    renderMenu();
    expect(screen.queryByText('Your usuals')).not.toBeInTheDocument();
  });
});
