// A pre-order card (P7-B.5): the price and the stepper follow the run the card offers.
import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCartStore, type CartLine } from '../features/cart/cartStore';
import { AddToCartContext } from '../features/cart/useAddToCart';
import { toCartRun } from '../features/cart/cartRules';
import type { MenuItem, PreorderRun } from '../types/api';
import { AddControl } from './AddControl';
import { FoodCard } from './FoodCard';
import { PopularRail } from './PopularRail';

const run: PreorderRun = {
  runId: 'r2',
  name: 'Ramen night',
  state: 'OPEN',
  opensAt: '2099-12-20T03:30:00.000Z',
  cutoffAt: '2099-12-25T11:30:00.000Z',
  pickupFrom: '2099-12-25T14:00:00.000Z',
  pickupUntil: '2099-12-25T15:00:00.000Z',
  ordersLeft: null,
  itemLeft: null,
  allowModifiers: false,
  allowNotes: false,
  price: 230,
  fixedChoices: ['Large'],
};
const ramen = {
  id: 'ramen',
  name: 'Ramen',
  description: 'Shoyu',
  price: 200,
  imageUrl: null,
  isAvailable: true,
  stockQuantity: null,
  modifierGroupIds: ['size'],
  preorder: [run],
} as unknown as MenuItem;
const line: CartLine = {
  lineKey: 'ramen',
  menuItemId: 'ramen',
  name: 'Ramen',
  unitPrice: 230,
  options: [],
  imageUrl: null,
  quantity: 1,
  maxQuantity: null,
};

beforeEach(() => {
  useCartStore.setState({
    lines: [],
    run: null,
    limits: { maxQuantityPerItem: 10, lowStockThreshold: 5 },
  });
});

describe('a pre-order card', () => {
  it("shows the run's price, on the list card and the rail", () => {
    render(
      <>
        <FoodCard item={ramen} onOpen={() => undefined} />
        <PopularRail id="popular" items={[ramen]} onOpen={() => undefined} />
      </>,
    );
    expect(screen.getAllByText('₹230')).toHaveLength(2);
    expect(screen.queryByText('₹200')).not.toBeInTheDocument();
  });

  it('steps the line only when the cart is for the run it offers', () => {
    const add = vi.fn(() => false);
    const control = (
      <AddToCartContext.Provider value={add}>
        <AddControl item={ramen} photoRef={createRef()} onCustomise={() => undefined} />
      </AddToCartContext.Provider>
    );
    useCartStore.setState({ lines: [line], run: toCartRun(run) });
    const { unmount } = render(control);
    expect(screen.getByRole('button', { name: /increase/i })).toBeInTheDocument();
    unmount();

    // A saved line for another run: Add asks the provider to replace the cart.
    useCartStore.setState({ run: toCartRun({ ...run, runId: 'r1' }) });
    render(control);
    expect(screen.queryByRole('button', { name: /increase/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Ramen to cart' }));
    expect(add).toHaveBeenCalledWith({ ...ramen, price: 230 }, 1, [], toCartRun(run));
  });
});
