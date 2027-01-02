import { describe, expect, it } from 'vitest';
import { makeOrder } from '../../test/orderFixture';
import type { StoreRun } from '../../types/api';
import type { Order } from '../../types/api';
import { interpolate } from '../../lib/i18n';
import {
  countByFilter,
  laneOf,
  laneOrders,
  matchesSearch,
  REJECT_NOTE_MAX,
  hasRefundablePayment,
  rejectBody,
  newPlacedOrders,
  queueOrder,
  visibleActionErrors,
  splitPreorders,
  alertOrders,
  tileLines,
  orderAge,
} from './staffBoardRules';

describe('visibleActionErrors', () => {
  const offline = { message: "We couldn't reach the server.", unreachable: true, at: 1_000 };
  const invalid = { message: 'Order #1012 is already Ready.', unreachable: false, at: 1_000 };

  it('shows both before the board has loaded again', () => {
    expect(visibleActionErrors({ a: offline, b: invalid }, 900)).toEqual({
      a: offline.message,
      b: invalid.message,
    });
    expect(visibleActionErrors({ a: offline }, null)).toEqual({ a: offline.message });
  });

  it('drops an unreachable error once the board loads after it, and keeps the others', () => {
    expect(visibleActionErrors({ a: offline, b: invalid }, 2_000)).toEqual({ b: invalid.message });
  });
});

describe('queueOrder', () => {
  const order = (id: string, status: Order['status'], createdAt: string) =>
    ({ id, status, createdAt }) as Order;
  const ids = (orders: Order[]) => queueOrder(orders).map((o) => o.id);

  it('puts active orders first, oldest first, then finished ones, newest first', () => {
    expect(
      ids([
        order('done-old', 'COLLECTED', '2026-01-01T08:00:00Z'),
        order('new-late', 'PLACED', '2026-01-01T10:00:00Z'),
        order('done-new', 'CANCELLED', '2026-01-01T09:00:00Z'),
        order('ready-early', 'READY', '2026-01-01T07:00:00Z'),
      ]),
    ).toEqual(['ready-early', 'new-late', 'done-new', 'done-old']);
  });

  it('treats equal times as a tie', () => {
    const t = '2026-01-01T08:00:00Z';
    expect(ids([order('a', 'PLACED', t), order('b', 'PLACED', t)])).toEqual(['a', 'b']);
  });

  const placed = (id: string, minute: number, position?: number) => ({
    ...order(id, 'PLACED', `2026-01-01T10:0${minute}:00Z`),
    prep: position === undefined ? undefined : { position, batch: null },
  });

  it("lines up placed orders by the kitchen's place, and by age when the API sends none", () => {
    expect(ids([placed('a2', 2, 1), placed('b', 1, 2), placed('a1', 0, 0)])).toEqual([
      'a1',
      'a2',
      'b',
    ]);
    expect(ids([placed('a2', 2), placed('b', 1), placed('a1', 0)])).toEqual(['a1', 'b', 'a2']);
  });

  // The phone's "All" list. Position for some pairs and age for others would run in a circle: a2 before b (position),
  // b before cooking and cooking before a2 (age).
  it('keeps a mixed list consistent: orders being prepared hold their slot, whatever order they arrive in', () => {
    const cooking = order('cooking', 'PREPARING', '2026-01-01T10:01:30Z');
    const list = [placed('a1', 0, 0), placed('b', 1, 2), cooking, placed('a2', 2, 1)];
    const want = ['a1', 'a2', 'cooking', 'b'];
    for (let turn = 0; turn < list.length; turn += 1)
      expect(ids([...list.slice(turn), ...list.slice(0, turn)])).toEqual(want);
    expect(ids([...list].reverse())).toEqual(want);
  });
});

describe('countByFilter', () => {
  const o = (status: Order['status']) => ({ status }) as Order;

  it('is all zeros for no orders', () => {
    expect(countByFilter([])).toEqual({
      ALL: 0,
      ACCEPT: 0,
      NEW: 0,
      PREPARING: 0,
      READY: 0,
      COLLECTED: 0,
    });
  });

  it('counts each status in its chip, and collected plus cancelled together under Done', () => {
    const orders = [
      o('AWAITING_ACCEPTANCE'),
      o('PLACED'),
      o('PLACED'),
      o('PREPARING'),
      o('READY'),
      o('COLLECTED'),
      o('CANCELLED'),
    ];
    expect(countByFilter(orders)).toEqual({
      ALL: 7,
      ACCEPT: 1,
      NEW: 2,
      PREPARING: 1,
      READY: 1,
      COLLECTED: 2,
    });
  });
});

describe('lanes', () => {
  const order = (
    id: string,
    status: Order['status'],
    createdAt: string,
    extra: Partial<Order> = {},
  ) =>
    ({
      id,
      status,
      createdAt,
      orderNumber: 1,
      customerName: 'Anu',
      pickup: null,
      ...extra,
    }) as Order;

  it('puts each status in its lane and leaves hidden statuses out', () => {
    expect(laneOf('AWAITING_ACCEPTANCE')).toBe('ACCEPT');
    expect(laneOf('PLACED')).toBe('NEW');
    expect(laneOf('PREPARING')).toBe('PREPARING');
    expect(laneOf('READY')).toBe('READY');
    expect(laneOf('CANCELLED')).toBe('COLLECTED');
    expect(laneOf('COLLECTED')).toBe('COLLECTED');
    expect(laneOf('PENDING_PAYMENT')).toBeNull();
  });

  it('orders each lane oldest first (Done newest first)', () => {
    const lanes = laneOrders(
      [
        order('n2', 'PLACED', '2026-01-01T10:00:00Z'),
        order('n1', 'PLACED', '2026-01-01T09:00:00Z'),
        order('d1', 'COLLECTED', '2026-01-01T07:00:00Z'),
        order('d2', 'CANCELLED', '2026-01-01T08:00:00Z'),
      ],
      '',
    );
    expect(lanes.NEW.map((o) => o.id)).toEqual(['n1', 'n2']);
    expect(lanes.COLLECTED.map((o) => o.id)).toEqual(['d2', 'd1']);
  });

  it('searches by token or name, ignoring case, spaces and dashes', () => {
    const a = order('a', 'PLACED', '2026-01-01T09:00:00Z', {
      pickup: { token: 'A-017', code: null, qrPayload: null },
      customerName: 'Meera Rao',
    });
    const b = order('b', 'READY', '2026-01-01T09:00:00Z', { customerName: 'Dev' });
    expect(matchesSearch(a, 'a017')).toBe(true);
    expect(matchesSearch(a, ' A 017 ')).toBe(true);
    expect(matchesSearch(a, 'meera')).toBe(true);
    expect(matchesSearch(a, 'dev')).toBe(false);
    expect(matchesSearch(a, '')).toBe(true);
    const lanes = laneOrders([a, b], 'dev');
    expect(lanes.NEW).toEqual([]);
    expect(lanes.READY).toEqual([b]);
  });

  it('counts as new only a PLACED order the previous poll did not hold, never on the first load', () => {
    const a = order('a', 'PLACED', '2026-01-01T09:00:00Z');
    const b = order('b', 'PLACED', '2026-01-01T09:00:00Z');
    const c = order('c', 'PREPARING', '2026-01-01T09:00:00Z');
    expect(newPlacedOrders(null, [a, b])).toEqual([]);
    expect(newPlacedOrders(new Set(['a']), [a, b, c])).toEqual([b]);
  });
});

describe('rejectBody', () => {
  it('needs a reason, trims the note, drops an empty one and refuses one over the bound', () => {
    expect(rejectBody(null, 'x')).toBeNull();
    expect(rejectBody('TOO_BUSY', '  ')).toEqual({ reason: 'TOO_BUSY' });
    expect(rejectBody('OTHER', '  sorry ')).toEqual({ reason: 'OTHER', note: 'sorry' });
    expect(rejectBody('OTHER', 'a'.repeat(REJECT_NOTE_MAX))).not.toBeNull();
    expect(rejectBody('OTHER', 'a'.repeat(REJECT_NOTE_MAX + 1))).toBeNull();
  });
});

describe('hasRefundablePayment', () => {
  it('is true for a paid online payment, partly refunded or not', () => {
    expect(hasRefundablePayment({ payment: null })).toBe(false);
    expect(hasRefundablePayment({ payment: { state: 'PENDING', provider: 'cashfree' } })).toBe(
      false,
    );
    expect(hasRefundablePayment({ payment: { state: 'PAID', provider: 'cashfree' } })).toBe(true);
    // cancel_order refunds what is left of a partly refunded payment too.
    expect(
      hasRefundablePayment({ payment: { state: 'PARTIALLY_REFUNDED', provider: 'cashfree' } }),
    ).toBe(true);
    expect(hasRefundablePayment({ payment: { state: 'REFUNDED', provider: 'cashfree' } })).toBe(
      false,
    );
  });
});

describe('splitPreorders (P7-B.5)', () => {
  const run = (id: string, closed: boolean): StoreRun => ({
    id,
    windowId: 'w1',
    name: 'Ramen night',
    pickupOn: '2026-12-25',
    cutoffAt: '2026-12-25T10:00:00.000Z',
    pickupFrom: '2026-12-25T14:00:00.000Z',
    pickupUntil: '2026-12-25T15:00:00.000Z',
    closed,
    orders: { total: 1, placed: 1, preparing: 0, ready: 0 },
  });
  const pre = (runId: string, status: Order['status'] = 'PLACED') =>
    makeOrder({
      status,
      preorder: {
        runId,
        name: 'Ramen night',
        pickupFrom: '2026-12-25T14:00:00.000Z',
        pickupUntil: '2026-12-25T15:00:00.000Z',
      },
    });
  const where = (order: Order, runs: StoreRun[] | null) =>
    splitPreorders([order], runs).waiting.length === 1 ? 'preorders' : 'live';

  it('keeps a pre-order out of the live lanes before its cutoff', () => {
    expect(where(pre('r1'), [run('r1', false)])).toBe('preorders');
  });

  it('puts it in the live lanes after the cutoff', () => {
    expect(where(pre('r1'), [run('r1', true)])).toBe('live');
  });

  it('puts it in the live lanes with no matching run, or when the runs could not be read', () => {
    expect(where(pre('r1'), [run('r2', false)])).toBe('live');
    expect(where(pre('r1'), null)).toBe('live');
  });

  it('holds every live pre-order out of the live lanes while the runs load, so none is started early', () => {
    const split = splitPreorders(
      [pre('r1'), pre('r2', 'CANCELLED'), makeOrder({ status: 'PLACED' })],
      null,
      true,
    );
    expect(split.waiting.map((o) => o.preorder?.runId)).toEqual(['r1']);
    expect(split.live).toHaveLength(2);
  });

  it('leaves ordinary and finished orders where they were', () => {
    expect(where(makeOrder({ status: 'PLACED' }), [run('r1', false)])).toBe('live');
    expect(where(pre('r1', 'CANCELLED'), [run('r1', false)])).toBe('live');
  });
});

describe('alertOrders (P7-B.5)', () => {
  it('watches nothing until the runs load, so a closed run’s pre-orders never ring as new on opening', () => {
    const live = [makeOrder({ status: 'PLACED' })];
    expect(alertOrders(live, live, true)).toBeNull();
    expect(alertOrders(live, live, false)).toBe(live);
    expect(alertOrders(null, [], false)).toBeNull();
  });
});

describe('tileLines', () => {
  const lines = (...notes: (string | null)[]) => ({
    items: notes.map((note, n) => ({
      id: `l${n}`,
      menuItemId: 'i1',
      name: `Dish ${n}`,
      unitPrice: 1,
      quantity: 1,
      lineTotal: 1,
      note,
    })),
  });

  it('keeps up to TILE_LINES and counts the rest', () => {
    expect(tileLines(lines(null, null, null))).toMatchObject({ hidden: 0, hiddenHasExtras: false });
    const five = tileLines(lines(null, null, null, null, null));
    expect(five.shown.map((i) => i.id)).toEqual(['l0', 'l1', 'l2']);
    expect(five.hidden).toBe(2);
  });

  it('signals a note only when it is on a hidden line', () => {
    expect(tileLines(lines('x', null, null, null)).hiddenHasExtras).toBe(false);
    expect(tileLines(lines(null, null, null, 'x')).hiddenHasExtras).toBe(true);
  });

  it('signals a hidden line made a way of its own (an option such as "no onion"), not only a note', () => {
    const order: Pick<Order, 'items'> = lines(null, null, null, null);
    order.items[3] = {
      ...order.items[3]!,
      modifiers: [{ optionId: 'o1', groupName: 'Onion', optionName: 'No onion', priceDelta: 0 }],
    };
    expect(tileLines(order).hiddenHasExtras).toBe(true);
  });
});

describe('orderAge', () => {
  const now = Date.parse('2026-01-01T10:05:00Z');
  const at = (status: Order['status']) => ({ status, createdAt: '2026-01-01T10:00:00Z' });

  it('says how long an order in hand has waited', () => {
    expect(orderAge(at('PREPARING'), now, interpolate)).toBe('5 min ago');
  });

  it('shows no age for a finished order, or before the board has a clock', () => {
    expect(orderAge(at('COLLECTED'), now, interpolate)).toBeNull();
    expect(orderAge(at('CANCELLED'), now, interpolate)).toBeNull();
    expect(orderAge(at('PLACED'), undefined, interpolate)).toBeNull();
  });
});
