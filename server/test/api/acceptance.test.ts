// P5 PR 14 (P5.5): a paid order waiting in AWAITING_ACCEPTANCE is accepted, rejected with a reason, or rejected for the
// store when its deadline passes (expire_acceptance); a rejection gives the stock back and refunds the whole payment.
// Destructive (local only): it moves money and stock.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { activePolicyVersion } from '../setup/payments';
import {
  createStoreMember,
  deleteTestUser,
  expectError,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  moveStatus,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';
import { useFlag } from '../setup/flags';

useOrdersFixture();

const TRACKED = 'Blueberry Muffin';
const UNTRACKED = 'Cold Coffee';

const checkout = async (user: TestUser, name = TRACKED, quantity = 1) => {
  const res = await api()
    .post('/api/checkout')
    .set(auth(user.token))
    .send({
      storeId,
      items: [{ menuItemId: menuItem(name).id, quantity }],
      idempotencyKey: randomUUID(),
      policyVersion: await activePolicyVersion(storeId),
      customerPhone: '9876543210',
    });
  expect(res.status).toBe(201);
  return res.body.order as { id: string; orderNumber: number };
};

/** A paid order the store must accept. */
async function awaiting(name = TRACKED, quantity = 1): Promise<string> {
  const order = await checkout(customer1, name, quantity);
  // The checkout attached its fake payment: confirm that one, as confirmPaidOrder does with the flag on.
  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select('provider, gateway_order_id, amount_paise')
    .eq('order_id', order.id)
    .single()
    .throwOnError();
  const { data: status } = await supabaseAdmin
    .rpc('confirm_payment', {
      p_order_id: order.id,
      p_provider: payment.provider,
      p_gateway_order_id: payment.gateway_order_id ?? '',
      p_amount_paise: payment.amount_paise,
      p_method: 'test',
      p_paid_at: new Date().toISOString(),
      p_acceptance_enabled: true,
    })
    .throwOnError();
  expect(status).toBe('AWAITING_ACCEPTANCE');
  return order.id;
}

const accept = (orderId: string, token = staff.token) =>
  api().post(`/api/stores/${storeId}/orders/${orderId}/accept`).set(auth(token));
const reject = (orderId: string, body: object, token = staff.token) =>
  api().post(`/api/stores/${storeId}/orders/${orderId}/reject`).set(auth(token)).send(body);

async function orderRow(orderId: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('status, status_reason, status_note, acceptance_deadline')
    .eq('id', orderId)
    .single()
    .throwOnError();
  return data;
}
async function refundsOf(orderId: string) {
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('amount_paise, reason, state')
    .eq('order_id', orderId)
    .throwOnError();
  return data;
}
async function totalOf(orderId: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('total_paise')
    .eq('id', orderId)
    .single()
    .throwOnError();
  return data.total_paise;
}
async function eventsOf(orderId: string, type: string) {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('actor, request_id, payload')
    .eq('aggregate_id', orderId)
    .eq('type', type)
    .throwOnError();
  return data;
}
async function stockOf(name: string) {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .select('stock_quantity')
    .eq('id', menuItem(name).id)
    .single()
    .throwOnError();
  return data.stock_quantity;
}
const pastDeadline = (orderId: string) =>
  supabaseAdmin
    .from('orders')
    .update({ acceptance_deadline: new Date(Date.now() - 1000).toISOString() })
    .eq('id', orderId)
    .throwOnError();
const expireAcceptance = async (now = new Date()) => {
  const { data } = await supabaseAdmin
    .rpc('expire_acceptance', { p_now: now.toISOString() })
    .throwOnError();
  return data;
};

// The customer's cancel by the policy waits for this flag (off by default since /break, 23 December 2026).
useFlag('cancellation_by_customer', true);

beforeAll(async () => {
  await supabaseAdmin
    .from('stores')
    .update({ acceptance_mode: 'ALL' })
    .eq('id', storeId)
    .throwOnError();
});
afterEach(async () => {
  await supabaseAdmin
    .from('menu_items')
    .update({ stock_quantity: 50 })
    .eq('id', menuItem(TRACKED).id)
    .throwOnError();
});
afterAll(async () => {
  await supabaseAdmin
    .from('stores')
    .update({ acceptance_mode: 'LIMITED_ITEMS' })
    .eq('id', storeId)
    .throwOnError();
});

describe('POST …/orders/:orderId/accept', () => {
  it('moves the order to PLACED with one order.accepted event naming the caller; a repeat is 200 with none', async () => {
    const id = await awaiting();
    const before = await api().get(`/api/orders/${id}`).set(auth(customer1.token));
    expect(before.body.order.acceptanceDeadline).toEqual(expect.any(String));

    const requestId = randomUUID();
    const res = await accept(id).set('x-request-id', requestId);
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({
      status: 'PLACED',
      acceptanceDeadline: null,
      statusReason: null,
    });
    const events = await eventsOf(id, 'order.accepted');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor: { id: staff.id },
      request_id: requestId,
      payload: { from: 'AWAITING_ACCEPTANCE', to: 'PLACED' },
    });

    const again = await accept(id);
    expect(again.status).toBe(200);
    expect(again.body.order.status).toBe('PLACED');
    expect(await eventsOf(id, 'order.accepted')).toHaveLength(1);
    // Accepting is not placing: the store's "new order" push already went out on order.awaiting_acceptance.
    expect(await eventsOf(id, 'order.placed')).toHaveLength(0);
  });

  it('is 409 once the order was rejected, and 404 for an order that is not there', async () => {
    const id = await awaiting();
    expect((await reject(id, { reason: 'TOO_BUSY' })).status).toBe(200);
    expectError(await accept(id), 409, 'INVALID_STATUS_TRANSITION');
    expectError(await accept(randomUUID()), 404, 'NOT_FOUND');
  });

  it("is 403 for the order's own customer: customers do not accept", async () => {
    const id = await awaiting();
    expect((await accept(id, customer1.token)).status).toBe(403);
    expect((await orderRow(id)).status).toBe('AWAITING_ACCEPTANCE');
  });
});

describe('POST …/orders/:orderId/reject', () => {
  it('returns the stock, refunds the whole payment and records the reason and note; a repeat is 200 with nothing more', async () => {
    const stock = await stockOf(TRACKED);
    const id = await awaiting(TRACKED, 2);
    expect(await stockOf(TRACKED)).toBe(stock! - 2);

    const res = await reject(id, { reason: 'OUT_OF_STOCK', note: '  Muffins ran out  ' });
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: 'REJECTED', statusReason: 'OUT_OF_STOCK' });
    expect(res.body.order.refunds).toEqual([
      expect.objectContaining({
        amountPaise: await totalOf(id),
        reason: 'REJECTED_BY_STORE',
        state: 'REQUESTED',
      }),
    ]);
    expect(await stockOf(TRACKED)).toBe(stock);
    expect(await orderRow(id)).toMatchObject({
      status_reason: 'OUT_OF_STOCK',
      status_note: 'Muffins ran out',
    });
    expect(await eventsOf(id, 'order.rejected')).toEqual([
      expect.objectContaining({
        actor: expect.objectContaining({ id: staff.id }),
        payload: expect.objectContaining({ reason: 'OUT_OF_STOCK' }),
      }),
    ]);

    const again = await reject(id, { reason: 'TOO_BUSY' });
    expect(again.status).toBe(200);
    expect(again.body.order.statusReason).toBe('OUT_OF_STOCK');
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await eventsOf(id, 'order.rejected')).toHaveLength(1);
    expect(await stockOf(TRACKED)).toBe(stock);
  });

  it.each([
    [{}, 'reason'],
    [{ reason: 'ACCEPTANCE_TIMEOUT' }, 'reason'],
    [{ reason: 'LATER' }, 'reason'],
    [{ reason: 'OTHER', note: 'x'.repeat(201) }, 'note'],
    [{ reason: 'OTHER', extra: true }, 'extra'],
  ])('refuses %j (400) and changes nothing', async (body, field) => {
    const id = await awaiting(UNTRACKED);
    const res = await reject(id, body);
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(JSON.stringify(res.body.error)).toContain(field);
    expect((await orderRow(id)).status).toBe('AWAITING_ACCEPTANCE');
  });

  it('is 409 once the order was accepted: a placed order is cancelled, not rejected', async () => {
    const id = await awaiting();
    expect((await accept(id)).status).toBe(200);
    expectError(await reject(id, { reason: 'OTHER' }), 409, 'INVALID_STATUS_TRANSITION');
    expect(await refundsOf(id)).toEqual([]);
  });
});

describe("the customer's cancel before the store answers", () => {
  it('is offered and free: the whole payment back and the stock returned', async () => {
    const stock = await stockOf(TRACKED);
    const id = await awaiting(TRACKED, 2);
    const detail = await api().get(`/api/orders/${id}`).set(auth(customer1.token));
    expect(detail.body.order.cancel).not.toBeNull();
    const res = await api().post(`/api/orders/${id}/cancel`).set(auth(customer1.token));
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('CANCELLED');
    expect(await refundsOf(id)).toEqual([
      { amount_paise: await totalOf(id), reason: 'CUSTOMER_CANCELLED', state: 'REQUESTED' },
    ]);
    expect(await stockOf(TRACKED)).toBe(stock);
  });
});

describe('expire_acceptance', () => {
  it('rejects only orders past their deadline, refunds them as ACCEPTANCE_TIMEOUT, and a second run does nothing', async () => {
    const stock = await stockOf(TRACKED);
    const due = await awaiting();
    const notYet = await awaiting();
    await pastDeadline(due);

    // At least ours: an order an earlier run left waiting may be due too.
    expect(await expireAcceptance()).toBeGreaterThanOrEqual(1);
    expect(await orderRow(due)).toMatchObject({
      status: 'REJECTED',
      status_reason: 'ACCEPTANCE_TIMEOUT',
    });
    expect(await refundsOf(due)).toEqual([
      { amount_paise: await totalOf(due), reason: 'ACCEPTANCE_TIMEOUT', state: 'REQUESTED' },
    ]);
    expect((await eventsOf(due, 'order.rejected'))[0]?.actor).toEqual({ type: 'SCHEDULER' });
    expect((await orderRow(notYet)).status).toBe('AWAITING_ACCEPTANCE');
    expect(await stockOf(TRACKED)).toBe(stock! - 1);

    expect(await expireAcceptance()).toBe(0);
    expect(await refundsOf(due)).toHaveLength(1);
    // The clock is injected: the other order is due an hour from now.
    expect(await expireAcceptance(new Date(Date.now() + 3_600_000))).toBeGreaterThanOrEqual(1);
    expect((await orderRow(notYet)).status).toBe('REJECTED');
  });

  it('an accept racing the deadline: exactly one wins, never both', async () => {
    for (let round = 0; round < 3; round += 1) {
      const id = await awaiting();
      await pastDeadline(id);
      const [res, expired] = await Promise.all([accept(id), expireAcceptance()]);
      const { status } = await orderRow(id);
      const accepted = (await eventsOf(id, 'order.accepted')).length;
      const rejected = (await eventsOf(id, 'order.rejected')).length;
      expect(accepted + rejected).toBe(1);
      if (status === 'PLACED') {
        expect([res.status, expired, await refundsOf(id)]).toEqual([200, 0, []]);
      } else {
        expect(status).toBe('REJECTED');
        expect(res.status).toBe(409);
        expect(await refundsOf(id)).toHaveLength(1);
      }
    }
  });
});

describe('the acceptance_flow flag at confirm time', () => {
  const setFlag = async (enabled: boolean) => {
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled })
      .eq('key', 'acceptance_flow')
      .throwOnError();
    invalidate();
  };
  afterAll(() => setFlag(false));

  it.each([
    [false, 'PLACED'],
    [true, 'AWAITING_ACCEPTANCE'],
  ] as const)('flag on %s: the paid order is %s', async (enabled, expected) => {
    await setFlag(enabled);
    const order = await checkout(customer2);
    await supabaseAdmin
      .from('fake_gateway_orders')
      .update({ status: 'PAID' })
      .eq('order_id', order.id)
      .throwOnError();
    const res = await api()
      .post(`/api/orders/${order.id}/payment/confirm`)
      .set(auth(customer2.token));
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe(expected);
  });
});

describe('the acceptance settings', () => {
  const patch = (body: object) =>
    api().patch(`/api/stores/${storeId}/settings`).set(auth(managerToken())).send(body);
  let manager: TestUser | undefined;
  const managerToken = () => manager?.token ?? '';
  beforeAll(async () => {
    manager = await createStoreMember(storeId, 'MANAGER');
  });
  afterAll(async () => {
    await patch({ acceptanceMode: 'ALL', acceptanceTimeoutSeconds: 300, slaBufferMinutes: 10 });
    await deleteTestUser(manager);
  });

  it('reads and writes the mode, the time to accept and the late margin', async () => {
    const res = await patch({
      acceptanceMode: 'AUTO',
      acceptanceTimeoutSeconds: 120,
      slaBufferMinutes: 5,
    });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({
      acceptanceMode: 'AUTO',
      acceptanceTimeoutSeconds: 120,
      slaBufferMinutes: 5,
    });
  });

  it.each([
    { acceptanceMode: 'SOMETIMES' },
    { acceptanceTimeoutSeconds: 59 },
    { acceptanceTimeoutSeconds: 901 },
    { slaBufferMinutes: -1 },
    { slaBufferMinutes: 61 },
  ])('refuses %j', async (body) => {
    expectError(await patch(body), 400, 'VALIDATION_ERROR');
  });
});

testStoreIsolation(
  'POST /api/stores/:storeId/orders/:orderId/accept',
  (http, store, orderId) => http.post(`/api/stores/${store}/orders/${orderId}/accept`),
  (store) => insertAwaiting(store),
);
testStoreIsolation(
  'POST /api/stores/:storeId/orders/:orderId/reject',
  (http, store, orderId) =>
    http.post(`/api/stores/${store}/orders/${orderId}/reject`).send({ reason: 'OTHER' }),
  (store) => insertAwaiting(store),
);

/** An unpaid order row waiting for acceptance at another store: enough for the isolation matrix. */
async function insertAwaiting(store: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('orders')
    .insert({
      user_id: customer1.id,
      store_id: store,
      store_name: 'Acceptance isolation',
      customer_name: 'Test',
      total_paise: 10_000,
      estimated_ready_at: new Date().toISOString(),
      status: 'AWAITING_ACCEPTANCE',
      acceptance_deadline: new Date(Date.now() + 300_000).toISOString(),
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

// moveStatus is the board helper every other suite uses: its accept and reject reach the same routes.
it('the shared board helper accepts and rejects through the same commands', async () => {
  const a = await awaiting(UNTRACKED);
  expect((await moveStatus(a, 'PLACED')).body.order.status).toBe('PLACED');
  const b = await awaiting(UNTRACKED);
  expect((await moveStatus(b, 'REJECTED')).body.order).toMatchObject({
    status: 'REJECTED',
    statusReason: 'OTHER',
  });
});
