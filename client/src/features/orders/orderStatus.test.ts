import { describe, expect, it } from 'vitest';
import {
  FALLBACK_STATUS_META,
  STAFF_FILTERS,
  STATUS_META,
  amountLabel,
  paysAtCounter,
  isActive,
  isLate,
  isTerminal,
  matchesFilter,
  statusMeta,
  stepIndex,
  placedAt,
  timelineEntries,
  timelineLabel,
  tileActionLabel,
} from './orderStatus';
import type { Order, OrderStatus, OrderTimelineEntry } from '../../types/api';

describe('isTerminal / isActive', () => {
  it('COLLECTED and CANCELLED are terminal', () => {
    expect(isTerminal('COLLECTED')).toBe(true);
    expect(isTerminal('CANCELLED')).toBe(true);
    expect(isActive('COLLECTED')).toBe(false);
  });

  it('PLACED, PREPARING and READY are active', () => {
    for (const status of ['PLACED', 'PREPARING', 'READY'] as OrderStatus[]) {
      expect(isTerminal(status)).toBe(false);
      expect(isActive(status)).toBe(true);
    }
  });
});

describe('stepIndex', () => {
  it('locates PLACED..COLLECTED on the happy path', () => {
    expect(stepIndex('PLACED')).toBe(0);
    expect(stepIndex('PREPARING')).toBe(1);
    expect(stepIndex('READY')).toBe(2);
    expect(stepIndex('COLLECTED')).toBe(3);
  });

  it('is -1 for CANCELLED (outside the happy path)', () => {
    expect(stepIndex('CANCELLED')).toBe(-1);
  });
});

describe('STATUS_META (COLLECTED wording)', () => {
  it('labels COLLECTED "Collected" everywhere it appears', () => {
    expect(STATUS_META.COLLECTED.label).toBe('Collected');
    expect(STATUS_META.COLLECTED.customerTitle).toBe('Collected');
  });

  it('READY\'s staff action is "Mark Collected", and its next status is COLLECTED', () => {
    expect(STATUS_META.READY.actionLabel).toBe('Mark Collected');
    expect(STATUS_META.READY.next).toBe('COLLECTED');
  });

  it('COLLECTED has no further action and cannot be cancelled', () => {
    expect(STATUS_META.COLLECTED.next).toBeNull();
    expect(STATUS_META.COLLECTED.actionLabel).toBeNull();
    expect(STATUS_META.COLLECTED.canCancel).toBe(false);
  });
});

// A copy of the server's ALLOWED_TRANSITIONS (server/src/services/order.service.ts). Nothing reads one side from the
// other, so a change to the server's table changes this one in the same PR, or staff see buttons the API refuses.
const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['COLLECTED'],
  COLLECTED: [],
  CANCELLED: [],
  PENDING_PAYMENT: [],
  AWAITING_ACCEPTANCE: [],
  REJECTED: [],
  EXPIRED: ['COLLECTED'],
  ABANDONED: [],
};

describe('STATUS_META agrees with the server transitions', () => {
  it.each(Object.entries(ALLOWED_TRANSITIONS) as [OrderStatus, OrderStatus[]][])(
    '%s: next and canCancel',
    (status, targets) => {
      expect(STATUS_META[status].next).toBe(targets.find((t) => t !== 'CANCELLED') ?? null);
      expect(STATUS_META[status].canCancel).toBe(targets.includes('CANCELLED'));
    },
  );
});

describe('matchesFilter', () => {
  function filter(key: (typeof STAFF_FILTERS)[number]['key']) {
    const found = STAFF_FILTERS.find((f) => f.key === key);
    if (!found) throw new Error(`missing staff filter: ${key}`);
    return found;
  }
  const all = filter('ALL');
  const newFilter = filter('NEW');
  const preparing = filter('PREPARING');
  const ready = filter('READY');
  const completed = filter('COLLECTED');

  it('ALL matches every listed status, and no tab matches an unpaid or abandoned order', () => {
    for (const status of Object.keys(STATUS_META) as OrderStatus[]) {
      const hidden = status === 'PENDING_PAYMENT' || status === 'ABANDONED';
      expect(matchesFilter(status, all)).toBe(!hidden);
      if (hidden) for (const f of STAFF_FILTERS) expect(matchesFilter(status, f)).toBe(false);
    }
  });

  it('puts an order awaiting the café under To accept (not New), and rejected and not collected ones under Done', () => {
    expect(matchesFilter('AWAITING_ACCEPTANCE', filter('ACCEPT'))).toBe(true);
    expect(matchesFilter('AWAITING_ACCEPTANCE', newFilter)).toBe(false);
    expect(STAFF_FILTERS[1]!.key).toBe('ACCEPT');
    expect(matchesFilter('REJECTED', completed)).toBe(true);
    expect(matchesFilter('EXPIRED', completed)).toBe(true);
  });

  it('NEW / PREPARING / READY match only their own status', () => {
    expect(matchesFilter('PLACED', newFilter)).toBe(true);
    expect(matchesFilter('PREPARING', newFilter)).toBe(false);
    expect(matchesFilter('PREPARING', preparing)).toBe(true);
    expect(matchesFilter('READY', ready)).toBe(true);
    expect(matchesFilter('READY', preparing)).toBe(false);
  });

  it('COLLECTED groups both COLLECTED and CANCELLED, and its tab is labelled "Done"', () => {
    expect(completed.label).toBe('Done');
    expect(matchesFilter('COLLECTED', completed)).toBe(true);
    expect(matchesFilter('CANCELLED', completed)).toBe(true);
    expect(matchesFilter('PLACED', completed)).toBe(false);
  });
});

function order(
  overrides: Partial<Order> = {},
): Pick<
  Order,
  | 'status'
  | 'paymentStatus'
  | 'payment'
  | 'estimatedReadyAt'
  | 'updatedAt'
  | 'createdAt'
  | 'readyAt'
> {
  return {
    status: 'PLACED',
    paymentStatus: 'PAID',
    payment: null,
    readyAt: null,
    estimatedReadyAt: '2026-09-26T10:15:00.000Z',
    updatedAt: '2026-09-26T10:05:00.000Z',
    createdAt: '2026-09-26T10:00:00.000Z',
    ...overrides,
  };
}

const online = { payment: { state: 'PAID', provider: 'fake' } } as const;

describe('amountLabel', () => {
  it('"Total paid" when paid online and not cancelled', () => {
    expect(amountLabel(order({ status: 'READY', paymentStatus: 'PAID', ...online }))).toBe(
      'Total paid',
    );
  });

  it('"Total" when cancelled, even if paid', () => {
    expect(amountLabel(order({ status: 'CANCELLED', paymentStatus: 'PAID', ...online }))).toBe(
      'Total',
    );
  });

  it('"Total" when not paid', () => {
    expect(amountLabel(order({ status: 'PLACED', paymentStatus: 'PENDING', ...online }))).toBe(
      'Total',
    );
  });

  // Production takes no money online: the server marks every order PAID, and the customer pays at the counter.
  it('"To pay at pickup" for an open order with no online payment, whatever paymentStatus says', () => {
    for (const status of ['PLACED', 'PREPARING', 'READY'] as const)
      expect(amountLabel(order({ status, paymentStatus: 'PAID', payment: null }))).toBe(
        'To pay at pickup',
      );
  });

  it('"Total" for a counter order once collected or cancelled, never "Total paid"', () => {
    for (const status of ['COLLECTED', 'CANCELLED'] as const)
      expect(amountLabel(order({ status, paymentStatus: 'PAID', payment: null }))).toBe('Total');
  });
});

describe('paysAtCounter', () => {
  it('is true only for an open, listed order with no online payment', () => {
    expect(paysAtCounter({ status: 'READY', payment: null })).toBe(true);
    expect(paysAtCounter({ status: 'READY', ...online })).toBe(false);
    expect(paysAtCounter({ status: 'COLLECTED', payment: null })).toBe(false);
    expect(paysAtCounter({ status: 'PENDING_PAYMENT', payment: null })).toBe(false);
  });
});

describe('timelineLabel', () => {
  it('a pre-order still to be made -> "Pickup" with its window, not a wait from now (P7-B.5)', () => {
    const preorder = {
      runId: 'r1',
      name: 'Ramen night',
      pickupFrom: '2026-12-25T14:00:00.000Z',
      pickupUntil: '2026-12-25T15:00:00.000Z',
    };
    expect(timelineLabel(order({ status: 'PLACED', preorder }))).toEqual({
      label: 'Pickup',
      iso: preorder.pickupFrom,
      until: preorder.pickupUntil,
    });
    expect(timelineLabel(order({ status: 'COLLECTED', preorder })).label).toBe('Collected');
  });

  it('READY -> "Ready since" at readyAt, not a later updatedAt (a wrong pickup code moves that)', () => {
    expect(timelineLabel(order({ status: 'READY', readyAt: '2026-09-26T10:02:00.000Z' }))).toEqual({
      label: 'Ready since',
      iso: '2026-09-26T10:02:00.000Z',
    });
  });

  it('READY with no readyAt (from before P5.9) -> "Ready since" at updatedAt', () => {
    expect(timelineLabel(order({ status: 'READY' }))).toEqual({
      label: 'Ready since',
      iso: '2026-09-26T10:05:00.000Z',
    });
  });

  it('COLLECTED -> "Collected" at updatedAt', () => {
    expect(timelineLabel(order({ status: 'COLLECTED' }))).toEqual({
      label: 'Collected',
      iso: '2026-09-26T10:05:00.000Z',
    });
  });

  it('CANCELLED -> "Placed" at createdAt', () => {
    expect(timelineLabel(order({ status: 'CANCELLED' }))).toEqual({
      label: 'Placed',
      iso: '2026-09-26T10:00:00.000Z',
    });
  });

  // /break (23 Dec): an unpaid order showed "Ready by about", a rejected one too, and the foot's "Placed" was the
  // checkout's start while the timeline's was the payment.
  it('PENDING_PAYMENT -> "Started" at createdAt, never an ETA', () => {
    expect(timelineLabel(order({ status: 'PENDING_PAYMENT' }))).toEqual({
      label: 'Started',
      iso: '2026-09-26T10:00:00.000Z',
    });
  });

  it('ABANDONED -> "Started" at createdAt: an expired unpaid checkout was never placed', () => {
    expect(timelineLabel(order({ status: 'ABANDONED' }))).toEqual({
      label: 'Started',
      iso: '2026-09-26T10:00:00.000Z',
    });
  });

  it("with acceptance on, the payment's awaiting_acceptance moment is when it was placed", () => {
    const paidAt = '2026-09-26T10:02:00.000Z';
    const timeline = [
      { type: 'awaiting_acceptance', at: paidAt, by: 'system' },
      { type: 'rejected', at: '2026-09-26T10:04:00.000Z', by: 'store' },
    ] satisfies OrderTimelineEntry[];
    expect(timelineLabel({ ...order({ status: 'REJECTED' }), timeline }).iso).toBe(paidAt);
  });

  it('REJECTED / EXPIRED -> "Placed", at the timeline\'s placed moment when there is one', () => {
    for (const status of ['REJECTED', 'EXPIRED'] as const)
      expect(timelineLabel(order({ status })).label).toBe('Placed');
    const placed = { type: 'placed', at: '2026-09-26T10:01:30.000Z', by: 'system' } as const;
    expect(timelineLabel({ ...order({ status: 'REJECTED' }), timeline: [placed] }).iso).toBe(
      placed.at,
    );
  });

  it('an unpaid checkout gets no invented "placed" line; the foot reads the timeline\'s placed time', () => {
    expect(timelineEntries({ ...order({ status: 'PENDING_PAYMENT' }), timeline: [] })).toEqual([]);
    expect(timelineEntries({ ...order({ status: 'PLACED' }), timeline: [] })).toHaveLength(1);
    const placed = { type: 'placed', at: '2026-09-26T10:01:30.000Z', by: 'system' } as const;
    expect(placedAt({ ...order({ status: 'PLACED' }), timeline: [placed] })).toBe(placed.at);
    expect(placedAt(order({ status: 'PLACED' }))).toBe('2026-09-26T10:00:00.000Z');
  });

  it('PLACED / PREPARING -> "Ready by about" at estimatedReadyAt', () => {
    expect(timelineLabel(order({ status: 'PLACED' }))).toEqual({
      label: 'Ready by about',
      iso: '2026-09-26T10:15:00.000Z',
    });
    expect(timelineLabel(order({ status: 'PREPARING' }))).toEqual({
      label: 'Ready by about',
      iso: '2026-09-26T10:15:00.000Z',
    });
  });
});

describe('statusMeta', () => {
  it('returns the rules for a known status', () => {
    expect(statusMeta('READY')).toBe(STATUS_META.READY);
  });

  it('falls back to a neutral "Updating…" with no staff action for an unknown status', () => {
    const meta = statusMeta('REFUNDED');
    expect(meta).toBe(FALLBACK_STATUS_META);
    expect(meta.label).toBe('Updating…');
    expect(meta.next).toBeNull();
    expect(meta.actionLabel).toBeNull();
    expect(meta.canCancel).toBe(false);
  });

  it('does not treat inherited object keys as statuses', () => {
    expect(statusMeta('toString')).toBe(FALLBACK_STATUS_META);
  });
});

describe('the payment states (P5)', () => {
  const PAYMENT_STATES: OrderStatus[] = [
    'PENDING_PAYMENT',
    'AWAITING_ACCEPTANCE',
    'REJECTED',
    'EXPIRED',
    'ABANDONED',
  ];

  it.each(PAYMENT_STATES)('%s has its own copy, never the "Updating…" fallback', (status) => {
    expect(statusMeta(status)).toBe(STATUS_META[status]);
    expect(statusMeta(status).label).not.toBe(FALLBACK_STATUS_META.label);
    expect(statusMeta(status).customerCopy.length).toBeGreaterThan(0);
  });

  it('only the unpaid and the awaiting-acceptance orders are still in progress for the customer', () => {
    expect(PAYMENT_STATES.filter(isActive)).toEqual(['PENDING_PAYMENT', 'AWAITING_ACCEPTANCE']);
  });

  it('"Total" for a rejected order, even if paid: it is refunded', () => {
    expect(amountLabel(order({ status: 'REJECTED', paymentStatus: 'PAID' }))).toBe('Total');
  });
});

describe('isLate / timelineEntries', () => {
  it('is late only while still to be made and found late by the server', () => {
    const breached = { slaBreachedAt: '2026-09-26T10:20:00.000Z' };
    expect(isLate({ ...breached, status: 'PLACED' })).toBe(true);
    expect(isLate({ ...breached, status: 'PREPARING' })).toBe(true);
    expect(isLate({ ...breached, status: 'READY' })).toBe(false);
    expect(isLate({ slaBreachedAt: null, status: 'PREPARING' })).toBe(false);
  });

  it('lets staff collect an expired order late', () => {
    expect(statusMeta('EXPIRED').next).toBe('COLLECTED');
    expect(statusMeta('EXPIRED').actionLabel).toBe('Collected late');
  });

  it("falls back to the order's own placed moment when events are gone", () => {
    expect(timelineEntries({ createdAt: 'c', timeline: [] })).toEqual([
      { type: 'placed', at: 'c', by: 'system' },
    ]);
    const kept = [{ type: 'ready' as const, at: 'r', by: 'store' }];
    expect(timelineEntries({ createdAt: 'c', timeline: kept })).toBe(kept);
  });
});

describe('tileActionLabel', () => {
  // Written out: the tile says the step in one word; a status with no short word keeps the full label (EXPIRED).
  it.each<[OrderStatus, string | null]>([
    ['PENDING_PAYMENT', null],
    ['AWAITING_ACCEPTANCE', null],
    ['PLACED', 'Start'],
    ['PREPARING', 'Ready'],
    ['READY', 'Hand over'],
    ['COLLECTED', null],
    ['CANCELLED', null],
    ['REJECTED', null],
    ['EXPIRED', 'Collected late'],
    ['ABANDONED', null],
  ])('%s → %s', (status, label) => {
    expect(tileActionLabel(status)).toBe(label);
  });

  it('offers nothing for a status this build does not know', () => {
    expect(tileActionLabel('SOMETHING_NEW' as OrderStatus)).toBeNull();
  });
});
