import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order, OrderCancel, OrderStatus } from '../../types/api';
import { ApiError } from '../../services/api';

const cancelOrder = vi.hoisted(() => vi.fn());
vi.mock('../../services/orders', () => ({ cancelOrder }));
const dropPersisted = vi.hoisted(() => vi.fn());
vi.mock('../../lib/useResource', () => ({ dropPersisted }));
const { CancelOrder } = await import('./CancelOrder');

const onCancelled = vi.fn();
const onRefused = vi.fn();
const PREORDER = {
  runId: 'r1',
  name: 'Ramen night',
  pickupFrom: '2026-12-16T13:00:00.000Z',
  pickupUntil: '2026-12-16T14:00:00.000Z',
};
const view = (
  cancel: Partial<OrderCancel> | null | undefined,
  status: OrderStatus = 'PLACED',
  preorder: typeof PREORDER | null = null,
) => (
  <CancelOrder
    order={
      {
        id: 'o1',
        status,
        store: { id: 's1', name: 'Campus Cafe', slug: 'cafe' },
        cancel,
        preorder,
      } as unknown as Order
    }
    onCancelled={onCancelled}
    onRefused={onRefused}
  />
);
const tap = (button: HTMLElement) => act(async () => void fireEvent.click(button));
const open = () => tap(screen.getByRole('button', { name: 'Cancel order' }));
const confirm = () => tap(screen.getAllByRole('button', { name: 'Cancel order' }).at(-1)!);

beforeEach(() => vi.clearAllMocks());

describe('CancelOrder', () => {
  it.each([null, undefined])('shows nothing when the server offers no cancel (%s)', (cancel) => {
    const { container } = render(view(cancel));
    expect(container).toBeEmptyDOMElement();
  });

  // P7-B PR 14b: a pre-order is free to cancel until its cutoff, which the café cannot start it before.
  it('offers a pre-order free until its cutoff, and says why once that has passed', () => {
    const { rerender } = render(
      view({ until: '2026-12-16T10:00:00.000Z', refundPercent: 100 }, 'PLACED', PREORDER),
    );
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeInTheDocument();
    expect(screen.queryByText(/unless the café starts it/)).not.toBeInTheDocument();
    rerender(view(null, 'PLACED', PREORDER));
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    expect(
      screen.getByText(/can no longer be cancelled: free cancelling ended at its cutoff/),
    ).toBeInTheDocument();
    // Ready: no cancel path takes it, whatever a moved pickup did to its deadline, so no cutoff is blamed.
    rerender(view(null, 'READY', PREORDER));
    expect(screen.queryByText(/free cancelling ended at its cutoff/)).not.toBeInTheDocument();
    expect(screen.getByText(/is ready and can no longer be cancelled/)).toBeInTheDocument();
    rerender(view(null, 'PENDING_PAYMENT', PREORDER));
    expect(screen.queryByText(/can no longer be cancelled/)).not.toBeInTheDocument();
    rerender(view(null, 'CANCELLED', PREORDER));
    expect(screen.queryByText(/can no longer be cancelled/)).not.toBeInTheDocument();
  });

  it("names the day of a pre-order's cutoff, which can be days away", () => {
    // Local noon on 2 Jan, seen from three days before: the same day in any timezone, never "Today" or "Tomorrow".
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2029, 11, 30, 12));
    try {
      const until = new Date(2030, 0, 2, 12).toISOString();
      render(view({ until, refundPercent: 100 }, 'PLACED', PREORDER));
      expect(screen.getByText(/Free until/).textContent).toMatch(/\b2 Jan\b/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says until when, or that only the café starting it ends it', () => {
    const { rerender, container } = render(view({ until: '2026-12-16T10:00:00.000Z' }));
    expect(container.querySelector('time')).toHaveAttribute('datetime', '2026-12-16T10:00:00.000Z');
    rerender(view({ until: null }));
    expect(screen.getByText('Free until the café starts it.')).toBeInTheDocument();
  });

  it('shows what comes back before the tap, and again in the question', async () => {
    const { rerender } = render(view({ until: null, refundPaise: 19500, refundPercent: 100 }));
    expect(screen.getByText("You'll get ₹195 back")).toBeInTheDocument();
    await open();
    expect(screen.getByRole('dialog')).toHaveTextContent("You'll get ₹195 back.");
    rerender(view({ until: null, refundPaise: 15600, refundPercent: 80 }));
    expect(screen.getByText("You'll get ₹156 back")).toBeInTheDocument();
    // A part-paise amount is shown exactly, and a part refund is not called free.
    rerender(view({ until: null, refundPaise: 15650, refundPercent: 80 }));
    expect(screen.getByText("You'll get ₹156.50 back")).toBeInTheDocument();
    expect(screen.queryByText(/Free/)).not.toBeInTheDocument();
    rerender(view({ until: null, refundPaise: 0, refundPercent: 0 }));
    expect(screen.getByText('Nothing comes back')).toBeInTheDocument();
  });

  it('asks first, confirms the refund it showed, and hands the cancelled order over', async () => {
    const cancelled = { id: 'o1', status: 'CANCELLED' };
    cancelOrder.mockResolvedValue(cancelled);
    render(view({ until: null, refundPaise: 15600, refundPercent: 80 }));
    await open();
    expect(cancelOrder).not.toHaveBeenCalled();
    await confirm();
    // The server refuses if it would now refund less than the 80% on screen (CANCEL_TERMS_CHANGED).
    expect(cancelOrder).toHaveBeenCalledExactlyOnceWith('o1', 80);
    expect(onCancelled).toHaveBeenCalledExactlyOnceWith(cancelled);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the reason on screen after a refusal, though the offer is gone', async () => {
    cancelOrder.mockRejectedValue(new ApiError(409, 'NOT_CANCELLABLE', 'Too late.'));
    const { rerender } = render(view({ until: null }));
    await open();
    await confirm();
    expect(onRefused).toHaveBeenCalledOnce();
    expect(onCancelled).not.toHaveBeenCalled();
    rerender(view(null));
    expect(screen.getByRole('alert')).toHaveTextContent('Too late.');
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });

  it('a lost answer leaves no error once the order turns out cancelled', async () => {
    cancelOrder.mockRejectedValue(new ApiError(0, 'UNREACHABLE', 'No connection.'));
    const { rerender, container } = render(view({ until: null }));
    await open();
    await confirm();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    // It may have landed, so the saved menu may be wrong about stock.
    expect(dropPersisted.mock.calls).toEqual([['menu:cafe'], ['menu:s1']]);
    rerender(view(null, 'CANCELLED'));
    expect(container).toBeEmptyDOMElement();
  });

  it('never says "until the café starts it" about an order it has started', () => {
    const { container, rerender } = render(view({ until: null }, 'PREPARING'));
    expect(container).not.toHaveTextContent('starts it');
    rerender(view({ until: '2026-12-16T10:00:00.000Z' }, 'PREPARING'));
    expect(container).not.toHaveTextContent('starts it');
  });

  // /break, 23 December 2026: the sheet read and sent the live poll, so a refund that fell while it was open was sent
  // as the new, lower percent, and the server's CANCEL_TERMS_CHANGED never saw what the person agreed to.
  it('a poll that lowers the refund while the question is open asks again, and sends nothing unseen', async () => {
    cancelOrder.mockResolvedValue({ id: 'o1', status: 'CANCELLED' });
    const { rerender } = render(view({ until: null, refundPaise: 19500, refundPercent: 100 }));
    await open();
    await act(async () => rerender(view({ until: null, refundPaise: 9750, refundPercent: 50 })));
    const changed = screen.getByRole('dialog');
    expect(changed).toHaveTextContent('The refund has changed');
    expect(changed).toHaveTextContent("You'll get ₹97.50 back now.");
    expect(screen.queryAllByRole('button', { name: 'Cancel order' })).toHaveLength(1);
    await tap(screen.getByRole('button', { name: 'See the new terms' }));
    expect(cancelOrder).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent("You'll get ₹97.50 back.");
    await confirm();
    expect(cancelOrder).toHaveBeenCalledExactlyOnceWith('o1', 50);
  });

  // Review of PR 348: a notice in place of the busy question would let it be closed while the cancel still runs.
  it('a cancel in flight keeps its locked question, whatever a poll brings', async () => {
    cancelOrder.mockReturnValue(new Promise(() => {}));
    const { rerender } = render(view({ until: null, refundPaise: 19500, refundPercent: 100 }));
    await open();
    await confirm();
    await act(async () => rerender(view({ until: null, refundPaise: 9750, refundPercent: 50 })));
    expect(screen.getByRole('dialog')).toHaveTextContent('Cancel this order?');
    expect(screen.queryByRole('button', { name: 'See the new terms' })).not.toBeInTheDocument();
    await act(async () => rerender(view(null)));
    expect(screen.getByRole('dialog')).toHaveTextContent('Cancel this order?');
  });

  it('a poll that raises the refund keeps the question, and sends the percent it showed', async () => {
    cancelOrder.mockResolvedValue({ id: 'o1', status: 'CANCELLED' });
    const { rerender } = render(view({ until: null, refundPaise: 15600, refundPercent: 80 }));
    await open();
    await act(async () => rerender(view({ until: null, refundPaise: 19500, refundPercent: 100 })));
    expect(screen.getByRole('dialog')).toHaveTextContent("You'll get ₹156 back.");
    await confirm();
    expect(cancelOrder).toHaveBeenCalledExactlyOnceWith('o1', 80);
  });

  it('a poll that ends the offer does not close an open question', async () => {
    const { rerender } = render(view({ until: null }));
    await open();
    await act(async () => rerender(view(null)));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('CancelOrder after a breach (P5.9)', () => {
  const late = (cancel: Partial<OrderCancel> | null, status: OrderStatus = 'PLACED') => (
    <CancelOrder
      order={
        {
          id: 'o1',
          status,
          slaBreachedAt: '2026-12-21T08:00:00.000Z',
          store: { id: 's1', name: 'Campus Cafe', slug: 'cafe' },
          cancel,
        } as unknown as Order
      }
      onCancelled={onCancelled}
      onRefused={onRefused}
    />
  );

  it('shows the late banner with "Cancel for a full refund", and the usual question opens', async () => {
    render(late({ until: null, refundPaise: 19500, refundPercent: 100 }, 'PREPARING'));
    expect(screen.getByText('Your order is running late.')).toBeInTheDocument();
    await tap(screen.getByRole('button', { name: 'Cancel for a full refund' }));
    expect(screen.getByRole('dialog')).toHaveTextContent("You'll get ₹195 back.");
  });

  it('shows no banner when the server offers no cancel', () => {
    const { container } = render(late(null));
    expect(container).toBeEmptyDOMElement();
  });

  it('shows no late banner for an order that is not late', () => {
    render(view({ until: null }));
    expect(screen.queryByText('Your order is running late.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeInTheDocument();
  });
});
