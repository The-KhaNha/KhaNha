import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeOrder } from '../../test/orderFixture';
import { OrderHero } from './OrderHero';
import type { Refund } from '../../types/api';

const refund: Refund = {
  amountPaise: 12000,
  state: 'PROCESSING',
  reason: 'CUSTOMER_CANCELLED',
  reference: null,
  requestedAt: '2026-12-20T10:00:00.000Z',
  processedAt: null,
};

const hero = (overrides: Parameters<typeof makeOrder>[0]) =>
  render(<OrderHero order={makeOrder(overrides)} onReorder={vi.fn()} reordering={false} />);

describe('OrderHero refunds', () => {
  it('a cancelled paid order says its money goes back and shows the refund', () => {
    hero({ status: 'CANCELLED', refunds: [refund] });
    expect(screen.getByText(/goes back to the account you paid from/)).toBeInTheDocument();
    expect(screen.queryByText(/weren't charged/)).not.toBeInTheDocument();
    expect(screen.getByText('Refund on its way · ₹120')).toBeInTheDocument();
  });

  it('a rejected order shows its refund too', () => {
    hero({
      status: 'REJECTED',
      refunds: [{ ...refund, reason: 'LATE_PAYMENT', state: 'PROCESSED' }],
    });
    expect(screen.getByText('Refunded · ₹120')).toBeInTheDocument();
  });

  it('an order with no refund shows no refund line', () => {
    hero({ status: 'CANCELLED', refunds: [] });
    expect(screen.queryByText(/Refund/)).not.toBeInTheDocument();
  });
});
