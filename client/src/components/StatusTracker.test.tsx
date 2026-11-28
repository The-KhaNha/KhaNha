import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { STATUS_META } from '../features/orders/orderStatus';
import type { OrderStatus } from '../types/api';
import { StatusTracker } from './StatusTracker';

const STATUSES = Object.keys(STATUS_META) as OrderStatus[];

describe('StatusTracker', () => {
  // The payment states sit outside the four-step flow; a page that polls one must not crash.
  it.each(STATUSES)('renders for %s without throwing', (status) => {
    const { container } = render(<StatusTracker status={status} />);
    expect(container.firstElementChild).not.toBeNull();
  });

  it('marks exactly the current step on the happy path', () => {
    const { container } = render(<StatusTracker status="PREPARING" />);
    expect(container.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(screen.getByLabelText('Order progress').children).toHaveLength(4);
  });

  it('shows the cancelled card for CANCELLED', () => {
    render(<StatusTracker status="CANCELLED" />);
    expect(screen.getByText(STATUS_META.CANCELLED.customerTitle)).toBeInTheDocument();
  });
});
