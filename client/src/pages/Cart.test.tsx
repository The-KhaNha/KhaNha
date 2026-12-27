import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../features/menu/useMenu', () => ({ useMenu: () => ({ menu: null }) }));

const { useCartStore } = await import('../features/cart/cartStore');
const { CartPage } = await import('./Cart');

describe('CartPage for a pre-order', () => {
  afterEach(() => vi.useRealTimers());

  it('says orders have closed when the cutoff passes on an open page', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T11:29:00.000Z'));
    useCartStore.setState({
      run: {
        runId: 'r1',
        name: 'Ramen night',
        cutoffAt: '2026-12-25T11:30:00.000Z',
        pickupFrom: '2026-12-25T14:00:00.000Z',
        pickupUntil: '2026-12-25T15:00:00.000Z',
        allowNotes: false,
      },
      lines: [
        {
          lineKey: 'i1',
          menuItemId: 'i1',
          options: [],
          name: 'Ramen',
          unitPrice: 200,
          imageUrl: null,
          quantity: 1,
          maxQuantity: null,
        },
      ],
    });
    render(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/orders have closed/)).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(61_000));
    expect(screen.getByText(/orders have closed/)).toBeInTheDocument();
  });
});
