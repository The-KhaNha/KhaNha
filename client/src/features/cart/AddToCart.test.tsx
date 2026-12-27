import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MenuItem } from '../../types/api';
import { AddToCartProvider } from './AddToCart';
import { useCartStore, type CartRun } from './cartStore';
import { useAddToCart } from './useAddToCart';

const item = {
  id: 'b1',
  name: 'Bun',
  price: 30,
  imageUrl: null,
  isAvailable: true,
} as unknown as MenuItem;
const bakery = { id: 's2', slug: 'bakery', name: 'Bakery' };
const cafeLine = {
  lineKey: 'c1',
  menuItemId: 'c1',
  options: [],
  name: 'Tea',
  unitPrice: 20,
  imageUrl: null,
  quantity: 1,
  maxQuantity: null,
};

const ramen: CartRun = {
  runId: 'r1',
  name: 'Ramen night',
  cutoffAt: '2099-12-25T11:30:00.000Z',
  pickupFrom: '2099-12-25T14:00:00.000Z',
  pickupUntil: '2099-12-25T15:00:00.000Z',
  allowNotes: false,
};

function AddButton({ run = null }: { run?: CartRun | null }) {
  const addToCart = useAddToCart();
  return <button onClick={() => addToCart(item, 1, [], run)}>Add</button>;
}

const renderMenu = (run: CartRun | null = null) =>
  render(
    <MemoryRouter initialEntries={['/s/bakery/menu']}>
      <Routes>
        <Route
          path="/s/bakery/menu"
          element={
            <AddToCartProvider store={bakery} rules={undefined}>
              <AddButton run={run} />
            </AddToCartProvider>
          }
        />
        <Route path="/cart" element={<p>Cart page</p>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  useCartStore.setState({
    storeId: 's1',
    storeSlug: 'cafe',
    storeName: 'Cafe',
    lines: [cafeLine],
    run: null,
  });
});

describe('adding from another store', () => {
  it('asks first, and Keep leaves the cart as it was', () => {
    renderMenu();
    fireEvent.click(screen.getByText('Add'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep my cart' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(useCartStore.getState().lines.map((l) => l.menuItemId)).toEqual(['c1']);
  });

  it('Replace starts a cart at the new store with the item', () => {
    renderMenu();
    fireEvent.click(screen.getByText('Add'));
    fireEvent.click(screen.getByRole('button', { name: 'Replace with Bakery' }));
    expect(useCartStore.getState()).toMatchObject({ storeId: 's2', storeName: 'Bakery' });
    expect(useCartStore.getState().lines.map((l) => l.menuItemId)).toEqual(['b1']);
  });
});

// P7-B.5: a cart is for now or for one pre-order's pickup; nothing moves between them silently.
describe('adding an item for another pickup', () => {
  const bun = { ...cafeLine, lineKey: 'b0', menuItemId: 'b0' };
  beforeEach(() => {
    useCartStore.setState({
      storeId: 's2',
      storeSlug: 'bakery',
      storeName: 'Bakery',
      lines: [bun],
      run: null,
    });
  });

  it('asks before a pre-order joins a cart for now, and Go to my cart leaves the cart as it was', () => {
    renderMenu(ramen);
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByRole('dialog')).toHaveTextContent('One pickup per cart');
    fireEvent.click(screen.getByRole('button', { name: 'Go to my cart' }));
    expect(screen.getByText('Cart page')).toBeInTheDocument();
    expect(useCartStore.getState()).toMatchObject({ run: null, lines: [bun] });
  });

  it('clears the cart for the pre-order on request', () => {
    renderMenu(ramen);
    fireEvent.click(screen.getByText('Add'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear my cart and add this' }));
    expect(useCartStore.getState().run).toEqual(ramen);
    expect(useCartStore.getState().lines.map((l) => l.menuItemId)).toEqual(['b1']);
  });

  it('asks before an item for now joins a pre-order cart, and between two runs', () => {
    useCartStore.setState({ run: ramen });
    const view = renderMenu(null);
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    view.unmount();
    renderMenu({ ...ramen, runId: 'r2' });
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(useCartStore.getState().lines).toEqual([bun]);
  });

  it('adds a line of the same run straight in', () => {
    useCartStore.setState({ run: ramen });
    renderMenu(ramen);
    fireEvent.click(screen.getByText('Add'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(2);
  });
});

describe('outside a store menu', () => {
  it('adds nothing: a line without its store could never be ordered', () => {
    useCartStore.setState({ storeId: null, storeSlug: null, storeName: null, lines: [] });
    render(<AddButton />);
    fireEvent.click(screen.getByText('Add'));
    expect(useCartStore.getState().lines).toEqual([]);
  });
});
