import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Order } from '../../types/api';
import { OrderDetailSheet } from './OrderDetailSheet';

vi.mock('../../services/orders', () => ({
  fetchStoreOrder: vi.fn().mockResolvedValue({ timeline: [] }),
  revealCustomerPhone: vi.fn(),
}));

const now = new Date().toISOString();
const order: Order = {
  preorder: null,
  id: 'o1',
  orderNumber: 7,
  status: 'PLACED',
  paymentStatus: 'PAID',
  total: 120,
  customerName: 'Anu',
  hasPhone: false,
  note: null,
  estimatedReadyAt: now,
  holdExpiresAt: null,
  acceptanceDeadline: null,
  promisedReadyAt: null,
  slaBreachedAt: null,
  readyAt: null,
  pickupDeadline: null,
  statusReason: null,
  refunds: [],
  payment: null,
  pickup: null,
  createdAt: now,
  updatedAt: now,
  store: { id: 's1', name: 'Campus Cafe', slug: 'campus-cafe', timezone: 'Asia/Kolkata' },
  items: [
    {
      note: null,
      id: 'l1',
      menuItemId: 'i1',
      name: 'Cold Coffee',
      unitPrice: 120,
      quantity: 1,
      lineTotal: 120,
    },
  ],
};

const sheet = (props: Partial<Parameters<typeof OrderDetailSheet>[0]> = {}) =>
  render(
    <OrderDetailSheet
      storeId="s1"
      order={order}
      pending={false}
      offline={false}
      onChangeStatus={() => {}}
      onClose={() => {}}
      {...props}
    />,
  );

describe('OrderDetailSheet', () => {
  // The tile of a pre-order before its cutoff has no step forward; the sheet offered "Start Preparing" anyway.
  it('offers a waiting pre-order no step forward, only Cancel: its batch starts it (P7-B.5)', () => {
    sheet({ waiting: true });
    expect(screen.queryByRole('button', { name: 'Start Preparing' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeInTheDocument();
  });

  it('shows no photo column when no line has a photo, and one per line when any does', () => {
    const { unmount } = sheet();
    expect(document.querySelector('[data-food-photo]')).toBeNull();
    unmount();
    sheet({
      order: {
        ...order,
        items: [
          { ...order.items[0]!, imageUrl: '/media/a/900.webp' },
          { ...order.items[0]!, id: 'l2' },
        ],
      },
    });
    expect(document.querySelectorAll('[data-food-photo]')).toHaveLength(2);
  });

  it('says "To collect" while a counter payment is due, and "Total" once collected', () => {
    const { unmount } = sheet();
    expect(screen.getByText('To collect')).toBeInTheDocument();
    unmount();
    sheet({ order: { ...order, status: 'COLLECTED' } });
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(screen.queryByText('To collect')).toBeNull();
  });

  it('cancels with a reason and a note, promising a refund only for a paid order', () => {
    const onChangeStatus = vi.fn();
    sheet({
      order: { ...order, payment: { state: 'PAID', provider: 'cashfree' } },
      onChangeStatus,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(screen.getByText(/will be refunded in full/)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Cancel and refund' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Out of stock'));
    expect(screen.queryByLabelText(/sold out/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Note for the café's records/), {
      target: { value: ' sorry ' },
    });
    fireEvent.click(confirm);
    expect(onChangeStatus).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o1' }),
      'CANCELLED',
      { reason: 'OUT_OF_STOCK', note: 'sorry' },
    );
  });

  it('promises no refund when cancelling an order with no payment record', () => {
    sheet();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(screen.getByText(/nothing will be refunded/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel and refund' })).toBeNull();
  });
});

describe('OrderDetailSheet action bar', () => {
  const bar = () => document.querySelector('.sticky');

  it.each(['COLLECTED', 'CANCELLED'] as const)('is absent for a %s order', (status) => {
    sheet({ order: { ...order, status } });
    expect(bar()).toBeNull();
  });

  it('holds the step forward and Cancel for a live order, and Collected late for an expired one', () => {
    const { unmount } = sheet();
    expect(bar()).toContainElement(screen.getByRole('button', { name: 'Start Preparing' }));
    expect(bar()).toContainElement(screen.getByRole('button', { name: 'Cancel order' }));
    unmount();
    sheet({ order: { ...order, status: 'EXPIRED' } });
    expect(bar()).toContainElement(screen.getByRole('button', { name: 'Collected late' }));
  });

  it('still shows a failed action on a finished order', () => {
    sheet({ order: { ...order, status: 'COLLECTED' }, error: 'Order not found.' });
    expect(bar()).toContainElement(screen.getByRole('alert'));
  });

  it('hands over through the pickup check, closing itself first, without collecting', () => {
    const onChangeStatus = vi.fn();
    const onClose = vi.fn();
    const onVerify = vi.fn();
    const ready = { ...order, status: 'READY' as const };
    sheet({ order: ready, onChangeStatus, onClose, onVerify });
    fireEvent.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onVerify).toHaveBeenCalledWith(ready);
    expect(onChangeStatus).not.toHaveBeenCalled();
  });

  it("says how long the order has waited by the board's clock", () => {
    sheet({ now: Date.parse(order.createdAt) + 5 * 60_000 });
    expect(screen.getByText(/5 min ago/)).toBeInTheDocument();
  });
});
