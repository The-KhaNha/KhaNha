// The item sheet's pickup choice against the cart's pickup and a cutoff that passes while it is open (P7-B.5).
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuItem, PreorderRun } from '../../types/api';
import { toCartRun } from '../cart/cartRules';
import { useCartStore, type CartLine } from '../cart/cartStore';
import { AddToCartContext } from '../cart/useAddToCart';
import { ItemDetailSheet } from './ItemDetailSheet';

const run = (runId: string, cutoffAt: string): PreorderRun => ({
  runId,
  name: `Night ${runId}`,
  state: 'OPEN',
  opensAt: '2099-12-20T03:30:00.000Z',
  cutoffAt,
  pickupFrom: '2099-12-28T14:00:00.000Z',
  pickupUntil: '2099-12-28T15:00:00.000Z',
  ordersLeft: null,
  itemLeft: null,
  allowModifiers: false,
  allowNotes: false,
  price: 230,
  fixedChoices: [],
});
const first = run('r1', '2099-12-25T11:30:00.000Z');
const second = run('r2', '2099-12-26T11:30:00.000Z');
const afterFirst = new Date(first.cutoffAt).getTime() + 1;

const ramen = (preorder: PreorderRun[]) =>
  ({
    id: 'ramen',
    category: 'Bowls',
    name: 'Ramen',
    description: 'Shoyu',
    price: 200,
    imageUrl: null,
    isAvailable: true,
    stockQuantity: null,
    modifierGroupIds: [],
    preorder,
  }) as unknown as MenuItem;

const sheet = (item: MenuItem) => {
  const add = vi.fn(() => true);
  render(
    <AddToCartContext.Provider value={add}>
      <ItemDetailSheet item={item} onClose={() => {}} />
    </AddToCartContext.Provider>,
  );
  return add;
};
const addButton = () => screen.getByRole('button', { name: /add to cart/i });
const closedNote = () => screen.queryByText(/no longer taking orders/);

beforeEach(() => {
  useCartStore.setState({
    lines: [],
    run: null,
    limits: { maxQuantityPerItem: 2, lowStockThreshold: 1 },
  });
});
afterEach(() => vi.restoreAllMocks());

describe("another pickup's cart", () => {
  it('does not count against this pickup, so the replace question can be reached', () => {
    useCartStore.setState({
      lines: [{ lineKey: 'ramen', menuItemId: 'ramen', quantity: 2 } as CartLine],
      run: toCartRun(first),
    });
    const add = sheet(ramen([first, second]));
    expect(screen.getByRole('button', { name: 'Already in your cart' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /Night r2/ }));
    fireEvent.click(addButton());
    expect(add).toHaveBeenCalledOnce();
  });
});

describe('a cutoff that passes while the sheet is open', () => {
  it('keeps the chosen pickup chosen and asks for another one', () => {
    const add = sheet(ramen([first, second]));
    fireEvent.click(screen.getByRole('radio', { name: /Night r1/ }));
    vi.spyOn(Date, 'now').mockReturnValue(afterFirst);
    fireEvent.click(screen.getByRole('button', { name: /increase/i }));
    expect(closedNote()).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Night r2/ })).not.toBeChecked();
    expect(addButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: /Night r2/ }));
    fireEvent.click(addButton());
    expect(add).toHaveBeenCalledWith(
      expect.anything(),
      2,
      [],
      expect.objectContaining({ runId: 'r2' }),
    );
  });

  // Nothing rerenders between the cutoff and the tap: untouched default, and an explicit choice.
  it.each([false, true])('refuses the tap on a closed pickup (chosen: %s)', (chosen) => {
    const add = sheet(ramen([first, second]));
    if (chosen) fireEvent.click(screen.getByRole('radio', { name: /Night r1/ }));
    vi.spyOn(Date, 'now').mockReturnValue(afterFirst);
    fireEvent.click(addButton());
    expect(add).not.toHaveBeenCalled();
    expect(screen.queryByText('Added')).not.toBeInTheDocument();
    expect(closedNote()).toBeInTheDocument();
    expect(addButton()).toBeDisabled();
  });

  it('says so when it was the only pickup', () => {
    const add = sheet(ramen([first]));
    vi.spyOn(Date, 'now').mockReturnValue(afterFirst);
    fireEvent.click(addButton());
    expect(add).not.toHaveBeenCalled();
    expect(closedNote()).toBeInTheDocument();
    expect(addButton()).toBeDisabled();
  });
});
