import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Order } from '../types/api';

// Counts the card's renders through the badge it always draws.
const badgeRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('./StatusBadge', async (importOriginal) => {
  const original = await importOriginal<typeof import('./StatusBadge')>();
  return {
    ...original,
    StatusBadge: (props: Parameters<typeof original.StatusBadge>[0]) => {
      badgeRenders.count += 1;
      return original.StatusBadge(props);
    },
  };
});
const { MemoOrderCard } = await import('./OrderCard');

const now = new Date().toISOString();
const order = (status: Order['status'] = 'COLLECTED', updatedAt = now): Order => ({
  preorder: null,
  id: 'o1',
  orderNumber: 7,
  status,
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
  updatedAt,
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
});

describe('MemoOrderCard in a polled history', () => {
  // A 200-order history re-rendered every card on every poll: ~400 ms long tasks on a cheap phone (2026-12-04, D1).
  it('does not re-render for an equal order in new objects or a new callback, and does for a change', () => {
    const view = (o: Order, reordering = false) => (
      <MemoryRouter>
        <MemoOrderCard order={o} onReorder={() => {}} reordering={reordering} />
      </MemoryRouter>
    );
    const { rerender } = render(view(order()));
    const first = badgeRenders.count;
    rerender(view(order()));
    expect(badgeRenders.count).toBe(first);
    rerender(view(order('COLLECTED'), true));
    expect(badgeRenders.count).toBe(first + 1);
    rerender(view(order('CANCELLED', new Date(Date.now() + 1000).toISOString()), true));
    expect(badgeRenders.count).toBe(first + 2);
  });

  // `updatedAt` moves with every server change, so it is the only thing that tells the memo the card has to redraw when
  // the id and status stayed put (here the total, e.g. a line the counter changed).
  it('redraws for a change the server made without moving the status', () => {
    const view = (o: Order) => (
      <MemoryRouter>
        <MemoOrderCard order={o} reordering={false} />
      </MemoryRouter>
    );
    const { rerender } = render(view(order()));
    expect(screen.getByText(/120/)).toBeInTheDocument();
    rerender(
      view({ ...order('COLLECTED', new Date(Date.now() + 1000).toISOString()), total: 150 }),
    );
    expect(screen.getByText(/150/)).toBeInTheDocument();
    expect(screen.queryByText(/120/)).not.toBeInTheDocument();
  });

  // The store's name lives on the stores row, so a rename does not move the order's `updatedAt` (code review, 2026-12-09).
  it('redraws when the store is renamed, though the order itself did not change', () => {
    const view = (o: Order) => (
      <MemoryRouter>
        <MemoOrderCard order={o} reordering={false} />
      </MemoryRouter>
    );
    const { rerender } = render(view(order()));
    rerender(view({ ...order(), store: { ...order().store, name: 'Campus Cafe North Gate' } }));
    expect(screen.getByText(/Campus Cafe North Gate/)).toBeInTheDocument();
  });

  // The pickup window's name is on another row too.
  it("redraws when a pre-order's pickup window is renamed", () => {
    const preorder = {
      runId: 'r1',
      name: 'Ramen night',
      pickupFrom: '2099-12-25T14:00:00.000Z',
      pickupUntil: '2099-12-25T15:00:00.000Z',
    };
    const view = (name: string) => (
      <MemoryRouter>
        <MemoOrderCard order={{ ...order('PLACED'), preorder: { ...preorder, name } }} />
      </MemoryRouter>
    );
    const { rerender } = render(view('Ramen night'));
    rerender(view('Noodle night'));
    expect(screen.getByText(/Noodle night/)).toBeInTheDocument();
  });
});

describe('OrderCard for a pre-order (P7-B.5)', () => {
  it('names its pickup, by which the history sorts it, instead of when it was placed', () => {
    const pre: Order = {
      ...order('PLACED'),
      preorder: {
        runId: 'r1',
        name: 'Ramen night',
        pickupFrom: '2099-12-25T14:00:00.000Z',
        pickupUntil: '2099-12-25T15:00:00.000Z',
      },
    };
    render(
      <MemoryRouter>
        <MemoOrderCard order={pre} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Ramen night · Pickup/)).toBeInTheDocument();
    expect(document.querySelector('time')).toHaveAttribute('datetime', '2099-12-25T14:00:00.000Z');
  });
});
