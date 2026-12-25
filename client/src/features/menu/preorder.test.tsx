// Pre-orders on the menu (P7-B.5): what a card's Add does, the card's chip and line, and the item sheet's pickup picker
// and fixed choice.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FoodCard } from '../../components/FoodCard';
import { PopularRail } from '../../components/PopularRail';
import type { MenuItem, ModifierGroup, PreorderRun } from '../../types/api';
import { useCartStore } from '../cart/cartStore';
import { AddToCartContext } from '../cart/useAddToCart';
import { ItemDetailSheet } from './ItemDetailSheet';
import { PreorderNote } from './PreorderNote';
import { cardAdd, cardRun, itemForRun } from './preorderRules';

const run = (over: Partial<PreorderRun> = {}): PreorderRun => ({
  runId: 'r1',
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
  ...over,
});
const groups: Record<string, ModifierGroup> = {
  size: {
    id: 'size',
    name: 'Size',
    minSelect: 1,
    maxSelect: 1,
    options: [
      { id: 'small', name: 'Small', priceDelta: 0, isDefault: true, isAvailable: true },
      { id: 'large', name: 'Large', priceDelta: 30, isDefault: false, isAvailable: true },
    ],
  },
};
const ramen = (preorder: PreorderRun[] | null, modifierGroupIds: string[] = ['size']) =>
  ({
    id: 'ramen',
    category: 'Bowls',
    name: 'Ramen',
    description: 'Shoyu',
    price: 200,
    imageUrl: null,
    isAvailable: true,
    stockQuantity: null,
    modifierGroupIds,
    preorder,
  }) as unknown as MenuItem;

beforeEach(() => {
  useCartStore.setState({
    lines: [],
    run: null,
    limits: { maxQuantityPerItem: 10, lowStockThreshold: 5 },
  });
});

describe('preorderRules', () => {
  it('adds an ordinary item for now, or opens its sheet for its choices', () => {
    expect(cardAdd(ramen(null, []))).toEqual({ kind: 'ADD', run: null });
    expect(cardAdd(ramen(null))).toEqual({ kind: 'SHEET' });
  });

  it('adds a pre-order item straight for its one run, asks among several, and adds nothing with none open', () => {
    const one = run();
    expect(cardAdd(ramen([one]))).toEqual({ kind: 'ADD', run: one });
    expect(cardAdd(ramen([one, run({ runId: 'r2' })]))).toEqual({ kind: 'SHEET' });
    expect(cardAdd(ramen([run({ state: 'UPCOMING' })]))).toEqual({ kind: 'NONE' });
    // Options on for the run: the customer chooses them in the sheet.
    expect(cardAdd(ramen([run({ allowModifiers: true })]))).toEqual({ kind: 'SHEET' });
  });

  it('names the soonest open run on the card, else the one to come', () => {
    const later = run({ state: 'UPCOMING', runId: 'r0' });
    expect(cardRun(ramen([later, run()]))?.runId).toBe('r1');
    expect(cardRun(ramen([later]))?.runId).toBe('r0');
    expect(cardRun(ramen(null))).toBeNull();
  });

  it("prices a fixed run's line at the run's price, choices in", () => {
    expect(itemForRun({ price: 200 }, run()).price).toBe(230);
    expect(itemForRun({ price: 200 }, run({ allowModifiers: true })).price).toBe(200);
    expect(itemForRun({ price: 200 }, null).price).toBe(200);
  });
});

describe('the pre-order chip and line', () => {
  it('shows the pickup and the cutoff of an open run', () => {
    render(<PreorderNote item={ramen([run()])} />);
    expect(screen.getByText('Pre-order', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Order by', { exact: false })).toBeInTheDocument();
    // The pickup names its own day: it is often not the cutoff's.
    const line = screen.getByText('Order by', { exact: false });
    const pickup = line.querySelector(`time[datetime="${run().pickupFrom}"]`);
    expect(pickup?.textContent).toContain(',');
  });

  it('says when orders open for a run to come, and nothing for an ordinary item', () => {
    const { container } = render(<PreorderNote item={ramen(null)} />);
    expect(container).toBeEmptyDOMElement();
    render(<PreorderNote item={ramen([run({ state: 'UPCOMING' })])} />);
    expect(screen.getByText('Orders open', { exact: false })).toBeInTheDocument();
  });
});

describe('the item sheet of a pre-order item', () => {
  const sheet = (item: MenuItem, add = vi.fn(() => true)) => {
    render(
      <AddToCartContext.Provider value={add}>
        <ItemDetailSheet item={item} groups={groups} onClose={() => {}} />
      </AddToCartContext.Provider>,
    );
    return add;
  };
  const addButton = () => screen.getByRole('button', { name: /add to cart/i });

  it('asks which pickup, and adds for the one chosen', () => {
    const add = sheet(ramen([run(), run({ runId: 'r2', name: 'Ramen night II' })]));
    fireEvent.click(screen.getByRole('radio', { name: /Ramen night II/ }));
    fireEvent.click(addButton());
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'ramen', price: 230 }),
      1,
      [],
      expect.objectContaining({ runId: 'r2' }),
    );
  });

  it('offers no options for a run made one way, says what it is made with, and prices it in', () => {
    sheet(ramen([run()]));
    expect(screen.queryByRole('radio', { name: /large/i })).not.toBeInTheDocument();
    expect(screen.getByText('Made with Large for this pre-order.')).toBeInTheDocument();
    expect(addButton()).toHaveTextContent('₹230');
  });
});

describe('a run at its cutoff on a menu loaded earlier', () => {
  it('adds nothing from the card at the exact instant, whatever the menu said', () => {
    const open = run();
    const cutoff = new Date(open.cutoffAt).getTime();
    expect(cardAdd(ramen([open]), cutoff - 1)).toEqual({ kind: 'ADD', run: open });
    expect(cardAdd(ramen([open]), cutoff)).toEqual({ kind: 'NONE' });
  });

  it('moves the card and the add to the next run still open', () => {
    const next = run({ runId: 'r2', cutoffAt: '2099-12-26T11:30:00.000Z' });
    const cutoff = new Date(run().cutoffAt).getTime();
    expect(cardRun(ramen([run(), next]), cutoff)?.runId).toBe('r2');
    expect(cardAdd(ramen([run(), next]), cutoff)).toEqual({ kind: 'ADD', run: next });
  });
});

describe('a card left open past its run cutoff', () => {
  afterEach(() => vi.useRealTimers());

  it('moves its price to the next run without anything else re-rendering it', () => {
    const next = run({ runId: 'r2', cutoffAt: '2099-12-26T11:30:00.000Z', price: 250 });
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(run().cutoffAt) - 1000);
    render(<FoodCard item={ramen([run(), next])} onOpen={() => {}} />);
    expect(screen.getByText('₹230')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('₹250')).toBeInTheDocument();
  });

  it('moves a Popular rail card price the same way', () => {
    const next = run({ runId: 'r2', cutoffAt: '2099-12-26T11:30:00.000Z', price: 250 });
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(run().cutoffAt) - 1000);
    render(<PopularRail id="popular" items={[ramen([run(), next])]} onOpen={() => {}} />);
    expect(screen.getByText('₹230')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('₹250')).toBeInTheDocument();
  });
});
