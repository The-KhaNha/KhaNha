import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api';
import { makeOrder } from '../../test/orderFixture';
import type { Order } from '../../types/api';
import { alertKnown, boardSeen } from './boardMemory';
import { StaffNewOrderNotice } from './StaffNewOrderNotice';

const board = vi.hoisted(() => ({
  orders: null as Order[] | null,
  error: null as unknown,
  retry: vi.fn(),
}));
vi.mock('./useOrders', () => ({
  useOrders: () => ({ ...board, isLoading: false, mutate: vi.fn(), updatedAt: 1 }),
}));
vi.mock('./useOrderRuns', () => ({
  useOrderRuns: () => ({ data: null, error: null, reload: () => {} }),
}));
const settings = vi.hoisted(() => ({
  features: {} as Record<string, boolean> | null,
  failed: null as unknown,
  retry: vi.fn(),
}));
vi.mock('../stores/useStores', () => ({ useStoreFeatures: () => settings }));
const alerted = vi.hoisted(() => vi.fn());
vi.mock('./useOrderAlert', () => ({ useOrderAlert: alerted }));

const placed = (id: string) => makeOrder({ id, status: 'PLACED' });
const el = () => (
  <MemoryRouter>
    <StaffNewOrderNotice storeId="s1" board="/staff/cafe" />
  </MemoryRouter>
);
const link = () => screen.queryByRole('link', { name: 'New order: open the board' });

beforeEach(() => {
  alertKnown.clear();
  boardSeen.clear();
  board.orders = null;
  board.error = null;
  settings.features = {};
  settings.failed = null;
});

describe('StaffNewOrderNotice', () => {
  it('after the board, says an order it did not hold arrived, and links back', () => {
    alertKnown.set('s1', new Set(['o1']));
    board.orders = [placed('o1'), placed('o2')];
    render(el());
    expect(link()).toHaveAttribute('href', '/staff/cafe');
    expect(alerted).toHaveBeenLastCalledWith(board.orders, 's1');
  });

  it('opened first, takes the first answer as old and leaves the board to flash what follows', () => {
    const { rerender } = render(el());
    board.orders = [placed('o1')];
    rerender(el());
    expect(link()).toBeNull();
    board.orders = [placed('o1'), placed('o2')];
    rerender(el());
    expect(link()).toBeInTheDocument();
    expect(boardSeen.get('s1')).toEqual(new Set(['o1']));
  });

  it('says when it cannot check', () => {
    board.error = new ApiError(0, 'UNREACHABLE', 'offline');
    render(el());
    expect(screen.getByText("Can't check for new orders")).toBeInTheDocument();
  });

  it("says when it cannot read the store's settings, though the orders load, and retries them", () => {
    settings.features = null;
    settings.failed = new ApiError(0, 'UNREACHABLE', 'offline');
    board.orders = [placed('o1')];
    render(el());
    expect(screen.getByText("Can't check for new orders")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(settings.retry).toHaveBeenCalledTimes(1);
    expect(board.retry).not.toHaveBeenCalled();
  });
});
