import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminStoreView, AdminViewOrder } from '../../types/api';

const svc = vi.hoisted(() => ({ fetchStoreView: vi.fn() }));
vi.mock('../../services/admin', () => svc);
const { StoreView } = await import('./StoreView');
const { ApiError } = await import('../../services/api');

const order = (extra: Partial<AdminViewOrder>): AdminViewOrder =>
  ({
    id: 'o1',
    orderNumber: 1001,
    status: 'PREPARING',
    total: 120,
    customerName: 'Asha',
    createdAt: '2026-12-25T10:00:00.000Z',
    items: [
      {
        id: 'l1',
        menuItemId: 'm1',
        name: 'Cold Coffee',
        unitPrice: 120,
        quantity: 1,
        lineTotal: 120,
      },
    ],
    pickup: { token: 'A-017', code: null, qrPayload: null },
    ...extra,
  }) as AdminViewOrder;

const view = (extra: Partial<AdminStoreView> = {}): AdminStoreView =>
  ({
    store: { id: 's1', name: 'North Cafe', status: 'SUSPENDED' },
    brand: { id: 'b1', name: 'Brew', slug: 'brew' },
    menu: [{ id: 'm1', name: 'Cold Coffee', category: 'Drinks', price: 120, isAvailable: false }],
    board: [order({}), order({ id: 'o2', orderNumber: 1000, status: 'COLLECTED' })],
    ...extra,
  }) as AdminStoreView;

describe('StoreView', () => {
  beforeEach(() => {
    svc.fetchStoreView.mockReset().mockResolvedValue(view());
  });

  it('shows the board split into open and finished, and the menu, with no action and no phone', async () => {
    render(<StoreView storeId="s1" />);
    expect(await screen.findByText('North Cafe')).toBeVisible();
    expect(screen.getByText('Suspended')).toBeVisible();
    expect(screen.getByText(/recorded in the audit log/)).toBeVisible();
    const open = screen.getByRole('region', { name: 'Open' });
    expect(within(open).getByText('#1001 · A-017')).toBeVisible();
    expect(
      within(screen.getByRole('region', { name: 'Finished' })).getByText(/#1000/),
    ).toBeVisible();
    const menu = screen.getByRole('region', { name: 'Menu' });
    expect(within(menu).getByText('Off')).toBeVisible();
    // Read-only: nothing to press, nothing to call.
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/call|phone/i)).toBeNull();
    expect(svc.fetchStoreView).toHaveBeenCalledTimes(1);
    expect(svc.fetchStoreView).toHaveBeenCalledWith('s1');
  });

  it('shows empty states for a store with no orders and no menu', async () => {
    svc.fetchStoreView.mockResolvedValue(view({ board: [], menu: [] }));
    render(<StoreView storeId="s1" />);
    expect(await screen.findByText('No orders on the board')).toBeVisible();
    expect(screen.getByText('No items on the menu')).toBeVisible();
  });

  it('shows an error with a retry', async () => {
    svc.fetchStoreView.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Store not found.'));
    render(<StoreView storeId="s1" />);
    expect(await screen.findByText("The store didn't load")).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    expect(await screen.findByText('North Cafe')).toBeVisible();
  });
});
