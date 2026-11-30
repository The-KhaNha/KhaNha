import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { STATUS_META } from '../features/orders/orderStatus';
import type { OrderStatus } from '../types/api';
import { StatusBadge } from './StatusBadge';

const STATUSES = Object.keys(STATUS_META) as OrderStatus[];
const NEW_STATES: OrderStatus[] = [
  'PENDING_PAYMENT',
  'AWAITING_ACCEPTANCE',
  'REJECTED',
  'EXPIRED',
  'ABANDONED',
];

describe('StatusBadge', () => {
  it('has copy for all ten statuses', () => {
    expect(STATUSES).toHaveLength(10);
  });

  it.each(NEW_STATES)('%s renders its own label, never "Updating…"', (status) => {
    render(<StatusBadge status={status} />);
    expect(screen.getByText(STATUS_META[status].label)).toBeInTheDocument();
    expect(screen.queryByText('Updating…')).toBeNull();
  });

  // The dot pulses only while the order is still moving for the customer.
  it.each([
    ['PENDING_PAYMENT', true],
    ['AWAITING_ACCEPTANCE', true],
    ['PLACED', true],
    ['REJECTED', false],
    ['EXPIRED', false],
    ['ABANDONED', false],
    ['COLLECTED', false],
  ] as const)('%s pulses: %s', (status, pulses) => {
    const { container } = render(<StatusBadge status={status} />);
    expect(container.querySelector('.pulse-soft') !== null).toBe(pulses);
  });
});
