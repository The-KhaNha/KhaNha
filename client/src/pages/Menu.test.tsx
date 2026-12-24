import { STANDARD_POLICY } from '../test/fixtures';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuResponse } from '../types/api';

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

  it('offers the 400px variant of a media cover beside the 900px one', () => {
    const base = `/media/stores/s1/variants/${'a'.repeat(16)}`;
    menu.store.imageUrl = `${base}-900.webp`;
    const { container } = renderMenu();
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe(`${base}-900.webp`);
    expect(img?.getAttribute('srcset')).toBe(`${base}-400.webp 400w, ${base}-900.webp 900w`);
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
