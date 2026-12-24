import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '../../types/api';
import { StaffOrderCard } from './StaffOrderCard';
import { STATUS_META } from './orderStatus';

const RLO = '‮';
const now = new Date().toISOString();
const order: Order = {
  preorder: null,
  id: 'o1',
  orderNumber: 7,
  status: 'PLACED',
  paymentStatus: 'PAID',
  total: 120,
  customerName: `Anu${RLO}evil`,
  hasPhone: false,
  note: `Less sugar${RLO}gnirts`,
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
  store: { id: 's1', name: 'Campus Cafe', slug: 'campus-cafe' },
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

describe('StaffOrderCard', () => {
  it('says what to cook together, and nothing for an order on its own', () => {
    const card = (prep: Order['prep']) => (
      <StaffOrderCard order={{ ...order, prep }} pending={false} onChangeStatus={() => {}} />
    );
    const { rerender } = render(card({ position: 0, batch: null }));
    expect(screen.queryByText(/Cook together/)).not.toBeInTheDocument();
    for (const kind of ['ITEM', 'CATEGORY'] as const) {
      rerender(card({ position: 0, batch: { kind, label: kind, quantity: 2 } }));
      expect(screen.getByText(`Cook together · ${kind} × 2`)).toBeInTheDocument();
    }
  });

  // The customer pays at the counter (no money is taken online): the card says what to take.
  it('labels the total "To collect" while a counter payment is due, and "Total" once collected', () => {
    const { rerender } = render(
      <StaffOrderCard order={order} pending={false} onChangeStatus={() => {}} />,
    );
    expect(screen.getByText('To collect')).toBeInTheDocument();
    rerender(
      <StaffOrderCard
        order={{ ...order, status: 'COLLECTED' }}
        pending={false}
        onChangeStatus={() => {}}
      />,
    );
    expect(screen.queryByText('To collect')).not.toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
  });

  // A direction override (U+202E) in the name would otherwise reverse the rest of its line.
  it('isolates customer-typed text in <bdi>, and shows no phone number (P6.4)', () => {
    const { container } = render(
      <StaffOrderCard order={order} pending={false} onChangeStatus={() => {}} />,
    );
    const isolated = [...container.querySelectorAll('bdi')].map((el) => el.textContent);
    expect(isolated).toEqual([order.customerName, order.note]);
    expect(screen.queryByText(/9876543210/)).toBeNull();
  });

  it("names each line's options at full size, so the kitchen makes it right (P3.2)", () => {
    const withOptions: Order = {
      ...order,
      items: [
        {
          ...order.items[0]!,
          modifiers: [
            { optionId: 'l', groupName: 'Size', optionName: 'Large', priceDelta: 20 },
            { optionId: null, groupName: 'Add-ons', optionName: 'Extra cheese', priceDelta: 20 },
          ],
        },
      ],
    };
    render(<StaffOrderCard order={withOptions} pending={false} onChangeStatus={() => {}} />);
    const options = screen.getByText('Large, Extra cheese');
    expect(options).toHaveClass('font-semibold');
    expect(options).not.toHaveClass('text-muted');
  });

  it('offers a waiting pre-order no step forward, only Cancel: its batch starts it (P7-B.5)', () => {
    const placed: Order = { ...order, status: 'PLACED' };
    render(<StaffOrderCard order={placed} pending={false} onChangeStatus={() => {}} waiting />);
    expect(screen.queryByRole('button', { name: 'Start Preparing' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeInTheDocument();
  });

  it("shows a line's note under it, so the kitchen sees 'no onions' (P7-B.5)", () => {
    const withNote: Order = { ...order, items: [{ ...order.items[0]!, note: 'No onions' }] };
    render(<StaffOrderCard order={withNote} pending={false} onChangeStatus={() => {}} />);
    expect(screen.getByText('No onions').tagName).toBe('BDI');
  });
});

describe('StaffOrderCard on a long board', () => {
  // Hundreds of orders scrolled and polled at 4x CPU dropped frames: a card off screen skips rendering (/break).
  it('skips rendering while off screen, with a size estimate that grows with its lines', () => {
    const { container } = render(
      <StaffOrderCard order={order} pending={false} onChangeStatus={() => {}} />,
    );
    const card = container.querySelector('article')!;
    expect(card.className).toContain('[content-visibility:auto]');
    expect(card.getAttribute('style')).toMatch(/contain-intrinsic-size:\s*auto [\d.]+rem/);
  });
});

describe('StaffOrderCard on the payment states', () => {
  // No staff move leaves these states yet (the status route refuses them), so the card offers no button.
  it.each(['REJECTED'] as const)('%s shows its label and no action or cancel button', (status) => {
    render(
      <StaffOrderCard order={{ ...order, status }} pending={false} onChangeStatus={() => {}} />,
    );
    expect(screen.getByText(STATUS_META[status].label)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('StaffOrderCard pickup token', () => {
  const pickup = { token: 'A-007', code: null, qrPayload: null };

  it('headlines the token and keeps the order number as a quiet reference', () => {
    render(
      <StaffOrderCard order={{ ...order, pickup }} pending={false} onChangeStatus={() => {}} />,
    );
    expect(screen.getByText('A-007')).toBeInTheDocument();
    expect(screen.getByText(/Order #7/)).toBeInTheDocument();
  });

  it('keeps #number for an order placed before tokens', () => {
    render(<StaffOrderCard order={order} pending={false} onChangeStatus={() => {}} />);
    expect(screen.getByText('#7')).toBeInTheDocument();
  });

  it('opens the check instead of collecting when the code is checked here', () => {
    const onChangeStatus = vi.fn();
    const onVerify = vi.fn();
    const ready = { ...order, pickup, status: 'READY' as const };
    render(
      <StaffOrderCard
        order={ready}
        pending={false}
        onChangeStatus={onChangeStatus}
        onVerify={onVerify}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(onVerify).toHaveBeenCalledWith(ready);
    expect(onChangeStatus).not.toHaveBeenCalled();
  });

  it('collects as before without the check', () => {
    const onChangeStatus = vi.fn();
    const ready = { ...order, pickup, status: 'READY' as const };
    render(<StaffOrderCard order={ready} pending={false} onChangeStatus={onChangeStatus} />);
    fireEvent.click(screen.getByRole('button', { name: STATUS_META.READY.actionLabel! }));
    expect(onChangeStatus).toHaveBeenCalledWith(ready, 'COLLECTED');
  });
});

describe('StaffOrderCard awaiting the café', () => {
  let awaiting: Order;

  // A frozen clock (Date only, so timers and the testing library stay real) keeps the countdown exact on a slow run.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    awaiting = {
      ...order,
      status: 'AWAITING_ACCEPTANCE',
      acceptanceDeadline: new Date(Date.now() + 151_000).toISOString(),
    };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts down to the deadline and accepts through the status callback', () => {
    const onChangeStatus = vi.fn();
    render(
      <StaffOrderCard
        order={awaiting}
        pending={false}
        onChangeStatus={onChangeStatus}
        onReject={() => {}}
      />,
    );
    expect(screen.getByRole('timer')).toHaveTextContent('Answer within 2:31');
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(onChangeStatus).toHaveBeenCalledWith(awaiting, 'PLACED');
  });

  it('stops the countdown at 0:00', () => {
    render(
      <StaffOrderCard
        order={{ ...awaiting, acceptanceDeadline: new Date(Date.now() - 5000).toISOString() }}
        pending={false}
        onChangeStatus={() => {}}
        onReject={() => {}}
      />,
    );
    expect(screen.getByRole('timer')).toHaveTextContent('Answer within 0:00');
  });

  it('needs a reason before Reject goes out, then sends it with the trimmed note', () => {
    const onReject = vi.fn();
    render(
      <StaffOrderCard
        order={awaiting}
        pending={false}
        onChangeStatus={() => {}}
        onReject={onReject}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const confirm = screen.getByRole('button', { name: 'Reject and refund' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Too busy right now'));
    fireEvent.change(screen.getByLabelText(/Note for the café's records/), {
      target: { value: ' back in 10 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject and refund' }));
    expect(onReject).toHaveBeenCalledWith(awaiting, {
      reason: 'TOO_BUSY',
      note: 'back in 10',
      soldOut: false,
    });
  });

  it('offers "mark sold out" for Out of stock only to someone who may edit stock', () => {
    const onReject = vi.fn();
    const { rerender } = render(
      <StaffOrderCard
        order={awaiting}
        pending={false}
        onChangeStatus={() => {}}
        onReject={onReject}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.click(screen.getByLabelText('Out of stock'));
    expect(screen.queryByLabelText('Also mark these items sold out')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reject and refund' }));
    expect(onReject).toHaveBeenCalledWith(awaiting, { reason: 'OUT_OF_STOCK', soldOut: false });

    rerender(
      <StaffOrderCard
        order={awaiting}
        pending={false}
        onChangeStatus={() => {}}
        onReject={onReject}
        canEditStock
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.click(screen.getByLabelText('Out of stock'));
    fireEvent.click(screen.getByLabelText('Also mark these items sold out'));
    fireEvent.click(screen.getByRole('button', { name: 'Reject and refund' }));
    expect(onReject).toHaveBeenLastCalledWith(awaiting, {
      reason: 'OUT_OF_STOCK',
      soldOut: true,
    });
  });

  it('blocks a note over 200 characters', () => {
    render(
      <StaffOrderCard
        order={awaiting}
        pending={false}
        onChangeStatus={() => {}}
        onReject={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.click(screen.getByLabelText('Closing soon'));
    fireEvent.change(screen.getByLabelText(/Note for the café's records/), {
      target: { value: 'a'.repeat(201) },
    });
    expect(screen.getByRole('button', { name: 'Reject and refund' })).toBeDisabled();
  });

  it('promises no refund when cancelling an order with no payment record', () => {
    render(<StaffOrderCard order={order} pending={false} onChangeStatus={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(screen.queryByText(/refunded in full/)).not.toBeInTheDocument();
    expect(screen.getByText(/nothing will be refunded/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel and refund' })).not.toBeInTheDocument();
  });

  it('needs a reason before Cancel goes out, offers no sold-out option, and sends { reason, note }', () => {
    const onChangeStatus = vi.fn();
    render(
      <StaffOrderCard
        order={{ ...order, payment: { state: 'PAID', provider: 'cashfree' } }}
        pending={false}
        onChangeStatus={onChangeStatus}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(screen.getByText(/will be refunded in full/)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Cancel and refund' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Out of stock'));
    expect(screen.queryByLabelText(/sold out/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Note for the café's records/), {
      target: { value: ' sorry ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel and refund' }));
    expect(onChangeStatus).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o1' }),
      'CANCELLED',
      {
        reason: 'OUT_OF_STOCK',
        note: 'sorry',
      },
    );
  });
});

describe('StaffOrderCard late and not collected (P5.9)', () => {
  const card = (o: Order, onChangeStatus = vi.fn()) =>
    render(<StaffOrderCard order={o} pending={false} onChangeStatus={onChangeStatus} />);

  it.each(['PLACED', 'PREPARING'] as const)('badges a %s order the server found late', (status) => {
    card({ ...order, status, slaBreachedAt: now });
    expect(screen.getByText('Late')).toBeInTheDocument();
  });

  it('shows no badge before a breach, or once the order is ready', () => {
    const { rerender } = card(order);
    expect(screen.queryByText('Late')).not.toBeInTheDocument();
    rerender(
      <StaffOrderCard
        order={{ ...order, status: 'READY', slaBreachedAt: now }}
        pending={false}
        onChangeStatus={() => {}}
      />,
    );
    expect(screen.queryByText('Late')).not.toBeInTheDocument();
  });

  it('offers "Collected late" on an expired order, which asks for COLLECTED', () => {
    const onChangeStatus = vi.fn();
    card({ ...order, status: 'EXPIRED' }, onChangeStatus);
    fireEvent.click(screen.getByRole('button', { name: 'Collected late' }));
    expect(onChangeStatus).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1' }), 'COLLECTED');
  });
});
