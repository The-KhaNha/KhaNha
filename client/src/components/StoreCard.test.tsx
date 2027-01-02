import { STANDARD_POLICY } from '../test/fixtures';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Store, StoreSummary } from '../types/api';
import type { Favourites } from '../features/stores/useFavouriteStores';
import { FavouriteButton } from './FavouriteButton';
import { StoreCard } from './StoreCard';
import { OpenPill } from './OpenPill';

// Both variants render it: a full store, with the list row's fields too.
const store: Store & StoreSummary = {
  allowOrderNotes: true,
  rating: null,
  tags: [],
  location: null,
  popularity: 0,
  id: 's1',
  slug: 'cafe',
  brand: { id: 'b1', name: 'Cafe', slug: 'cafe' },
  area: null,
  address: null,
  name: 'Campus Cafe',
  tagline: 'Coffee',
  description: 'Quick bites.',
  imageUrl: `/media/stores/s1/variants/${'a'.repeat(16)}-900.webp`,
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

describe('StoreCard cover', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['full', 'compact'] as const)(
    'takes a photo that fails to load out, so no broken-image box shows (%s)',
    (variant) => {
      const { container } = render(
        <MemoryRouter>
          <StoreCard store={store} variant={variant} />
        </MemoryRouter>,
      );
      const photo = container.querySelector('img');
      expect(photo).not.toBeNull();
      fireEvent.error(photo!);
      expect(container.querySelector('img')).toBeNull();
    },
  );

  it('asks for the cover first (the page’s largest paint), without a React warning', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <MemoryRouter>
        <StoreCard store={store} />
      </MemoryRouter>,
    );
    const img = screen.getByAltText('Campus Cafe storefront');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.getAttribute('loading')).toBe('eager');
    // The 400px file first, the fastest large paint on a slow link; useSharperPhoto swaps in the 900px one later.
    expect(img.getAttribute('src')).toContain(`${'a'.repeat(16)}-400.webp`);
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(consoleError).not.toHaveBeenCalled();
  });

  // A paused store's label is what staff typed (P6 follow-up): one long unbroken word ran the cover pill past a 360px
  // screen. jsdom has no layout, so this holds the two classes that keep it inside: wrap anywhere, and the cover's cap.
  it('keeps a long staff message inside the card: the pill wraps anywhere and the cover caps its width', () => {
    const label = `Closed${'x'.repeat(80)}`;
    render(
      <MemoryRouter>
        <StoreCard store={{ ...store, isOpen: false, openState: 'PAUSED', openLabel: label }} />
      </MemoryRouter>,
    );
    const pill = screen.getByText(label);
    expect(pill).toHaveClass('wrap-anywhere');
    expect(pill).toHaveClass('max-w-[calc(100%-2rem)]');
  });
});

describe('StoreCard compact', () => {
  const renderCompact = (priority = false, overrides: Partial<Store> = {}) =>
    render(
      <MemoryRouter>
        <StoreCard
          variant="compact"
          store={{ ...store, area: 'North Gate', ...overrides }}
          priority={priority}
        />
      </MemoryRouter>,
    );

  it('is one link to the store page with its name, area and open state', () => {
    renderCompact(false, { openLabel: 'Closes at 9:00 PM' });
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/s/cafe');
    expect(link).toHaveTextContent('Campus Cafe');
    expect(link).toHaveTextContent('North Gate');
    expect(link).toHaveTextContent('Closes at 9:00 PM');
  });

  it('loads the photo lazily, or eagerly with high priority for the first card', () => {
    const { container, unmount } = renderCompact();
    const lazy = container.querySelector('img')!;
    expect(lazy.getAttribute('loading')).toBe('lazy');
    expect(lazy.getAttribute('fetchpriority')).toBeNull();
    unmount();
    const first = renderCompact(true).container.querySelector('img')!;
    expect(first.getAttribute('loading')).toBe('eager');
    expect(first.getAttribute('fetchpriority')).toBe('high');
    // An 80px thumbnail takes the 400px file alone: a 3x screen would pick the 900px one from a srcset.
    expect(first.getAttribute('src')).toContain(`${'a'.repeat(16)}-400.webp`);
    expect(first.hasAttribute('srcset')).toBe(false);
  });
});

describe('StoreCard rating', () => {
  it.each(['full', 'compact'] as const)(
    '%s: stars and count, or nothing without ratings',
    (variant) => {
      const rated = { ...store, rating: { value: 4, count: 120 } };
      const { rerender, container } = render(
        <MemoryRouter>
          <StoreCard variant={variant} store={rated} />
        </MemoryRouter>,
      );
      expect(screen.getByText('Rated 4.0 out of 5 from 120 ratings')).toBeInTheDocument();
      expect(container).toHaveTextContent('(120)');
      rerender(
        <MemoryRouter>
          <StoreCard variant={variant} store={store} />
        </MemoryRouter>,
      );
      expect(screen.queryByText(/^Rated /)).not.toBeInTheDocument();
    },
  );
});

describe('OpenPill', () => {
  it.each([
    ['OPEN', null, 'Open'],
    ['CLOSING_SOON', null, 'Closing soon'],
    ['CLOSED', null, 'Closed'],
    ['PAUSED', null, 'Paused'],
    ['UNAVAILABLE', null, 'Unavailable'],
    ['OPEN', 'Closes at 9:00 PM', 'Closes at 9:00 PM'],
    ['CLOSED', 'Opens tomorrow at 8:00 AM', 'Opens tomorrow at 8:00 AM'],
    ['CLOSED', 'Closed for Diwali', 'Closed for Diwali'],
    ['PAUSED', 'Paused · back at 3:40 PM', 'Paused · back at 3:40 PM'],
  ] as const)('%s with %s reads "%s"', (state, label, text) => {
    render(<OpenPill state={state} label={label} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe('StoreCard compact: search and cuisine', () => {
  it('marks what a search matched and lists the cuisine on one line', () => {
    const { container } = render(
      <MemoryRouter>
        <StoreCard
          variant="compact"
          store={{ ...store, area: 'North Gate' }}
          tags={['Thali', 'Rolls']}
          highlight={{ name: [[0, 6]], area: [[6, 10]] }}
        />
      </MemoryRouter>,
    );
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([
      'Campus',
      'Gate',
    ]);
    expect(screen.getByRole('heading')).toHaveTextContent('Campus Cafe');
    expect(screen.getByText('Thali · Rolls')).toHaveClass('truncate');
  });
});

describe('StoreCard with an action', () => {
  it.each(['full', 'compact'] as const)(
    'keeps the heart outside every link, with its name and pressed state (%s)',
    (variant) => {
      const favourites: Favourites = {
        on: true,
        signedIn: true,
        loaded: true,
        isLoading: false,
        storeIds: ['s1'],
        suggestedStoreIds: [],
        errorOf: () => '',
        toggle: () => Promise.resolve(null),
      };
      const { container } = render(
        <MemoryRouter>
          <StoreCard
            variant={variant}
            store={store}
            action={<FavouriteButton store={store} favourites={favourites} />}
          />
        </MemoryRouter>,
      );
      const heart = screen.getByRole('button', { name: 'Remove Campus Cafe from My restaurants' });
      expect(heart).toHaveAttribute('aria-pressed', 'true');
      expect(container.querySelector('a button, a a, a input, a [tabindex]')).toBeNull();
    },
  );
});
