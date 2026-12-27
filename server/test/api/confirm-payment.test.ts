// P5 PRs 08 and 09: confirm_payment at the RPC (every branch: the repeat, the amount, a late payment with and without
// stock, acceptance, a failed payment), then POST /api/orders/:id/payment/confirm and /payment/session against the
// fake provider, and the paid lifecycle walked with its events. Destructive (local only): it moves money and stock.
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as orderService from '../../src/services/order.service';
import { SYSTEM_CONTEXT, confirmPaidOrder } from '../../src/services/payment.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError, type TestUser } from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  moveStatus,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();

const TRACKED = 'Blueberry Muffin';
const UNTRACKED = 'Cold Coffee';

const checkout = async (user: TestUser, items: { menuItemId: string; quantity: number }[]) => {
  const res = await api().post('/api/checkout').set(auth(user.token)).send({
    storeId,
    items,
    idempotencyKey: randomUUID(),
    policyVersion: 0,
    customerPhone: '9876543210',
  });
  expect(res.status).toBe(201);
  return res.body.order as { id: string; orderNumber: number };
};

const one = (name: string, quantity = 1) => [{ menuItemId: menuItem(name).id, quantity }];

async function paymentOf(orderId: string) {
  const { data } = await supabaseAdmin
    .from('payments')
    .select('id, provider, gateway_order_id, state, method, paid_at')
    .eq('order_id', orderId)
    .single()
    .throwOnError();
  return data;
}

async function orderRow(orderId: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select(
      'status, payment_status, paid_at, pickup_token, hold_expires_at, acceptance_deadline, promised_ready_at, sla_deadline, commission_bps',
    )
    .eq('id', orderId)
    .single()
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

const setStock = (name: string, stock: number | null) =>
  supabaseAdmin
    .from('menu_items')
    .update({ stock_quantity: stock })
    .eq('id', menuItem(name).id)
    .throwOnError();

/** confirm_payment for the order's own payment, as confirmPaidOrder calls it. */
async function confirm(
  orderId: string,
  options: { amountPaise?: number; acceptance?: boolean } = {},
) {
  const payment = await paymentOf(orderId);
  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('total_paise')
    .eq('id', orderId)
    .single()
    .throwOnError();
  return supabaseAdmin.rpc('confirm_payment', {
    p_order_id: orderId,
    p_provider: payment.provider,
    p_gateway_order_id: payment.gateway_order_id,
    p_amount_paise: options.amountPaise ?? order.total_paise,
    p_method: 'upi',
    p_paid_at: new Date().toISOString(),
    p_acceptance_enabled: options.acceptance ?? false,
  });
}

async function eventsOf(type: string, filter: { aggregateId?: string; orderId?: string }) {
  let query = supabaseAdmin.from('domain_events').select('id, payload').eq('type', type);
  if (filter.aggregateId) query = query.eq('aggregate_id', filter.aggregateId);
  if (filter.orderId) query = query.eq('payload->>orderId', filter.orderId);
  return (await query.throwOnError()).data;
}

async function journalsOf(orderId: string, kind: string) {
  const { data } = await supabaseAdmin
    .from('ledger_transactions')
    .select('id')
    .eq('order_id', orderId)
    .eq('kind', kind)
    .throwOnError();
  return data;
}

const abandon = (orderId: string) =>
  supabaseAdmin
    .rpc('abandon_checkout', { p_order_id: orderId, p_reason: 'HOLD_EXPIRED' })
    .throwOnError();

const setFake = (orderId: string, status: 'PAID' | 'FAILED' | 'PENDING') =>
  supabaseAdmin
    .from('fake_gateway_orders')
    .update({ status })
    .eq('order_id', orderId)
    .throwOnError();

afterEach(async () => {
  await setStock(TRACKED, 50);
  await supabaseAdmin
    .from('stores')
    .update({ acceptance_mode: 'LIMITED_ITEMS' })
    .eq('id', storeId)
    .throwOnError();
});

describe('confirm_payment', () => {
  it('confirms once: concurrent and repeated calls leave one event, one journal, one token', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    const results = await Promise.all([confirm(order.id), confirm(order.id), confirm(order.id)]);
    for (const { error, data } of results) {
      expect(error).toBeNull();
      expect(data).toBe('PLACED');
    }
    expect((await confirm(order.id)).data).toBe('PLACED');
    const payment = await paymentOf(order.id);
    expect(payment).toMatchObject({ state: 'PAID', method: 'upi' });
    expect(await eventsOf('payment.confirmed', { aggregateId: payment.id })).toHaveLength(1);
    expect(await eventsOf('order.placed', { aggregateId: order.id })).toHaveLength(1);
    expect(await journalsOf(order.id, 'PAYMENT_CONFIRMED')).toHaveLength(1);
    const row = await orderRow(order.id);
    expect(row).toMatchObject({ status: 'PLACED', payment_status: 'PAID', hold_expires_at: null });
    expect(row.pickup_token).toMatch(/^\d{3,}$/);
    expect(row.commission_bps).toBe(0);
    // The breach line is the promise plus the store's buffer (10 minutes by default).
    expect(Date.parse(row.sla_deadline ?? '') - Date.parse(row.promised_ready_at ?? '')).toBe(
      10 * 60_000,
    );
  });

  it('refuses an amount that is not the order total and changes nothing', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    const { error } = await confirm(order.id, { amountPaise: 1 });
    expect(error).toMatchObject({ code: 'P0001', message: 'PAYMENT_AMOUNT_MISMATCH' });
    expect((await paymentOf(order.id)).state).toBe('CREATED');
    expect((await orderRow(order.id)).status).toBe('PENDING_PAYMENT');
    expect(await journalsOf(order.id, 'PAYMENT_CONFIRMED')).toHaveLength(0);
  });

  it('a late payment with the stock still there takes it again and places the order', async () => {
    await setStock(TRACKED, 5);
    const order = await checkout(customer1, one(TRACKED, 2));
    await abandon(order.id);
    expect(await stockOf(TRACKED)).toBe(5);
    expect((await confirm(order.id)).data).toBe('PLACED');
    expect(await stockOf(TRACKED)).toBe(3);
    const { data: lines } = await supabaseAdmin
      .from('order_items')
      .select('reserved_quantity')
      .eq('order_id', order.id)
      .throwOnError();
    expect(lines.map((line) => line.reserved_quantity)).toEqual([2]);
  });

  it('a late payment with the last unit gone is REJECTED and refunded in full, with no token', async () => {
    await setStock(TRACKED, 1);
    const order = await checkout(customer1, one(TRACKED));
    await abandon(order.id);
    await checkout(customer2, one(TRACKED)); // takes the last unit
    expect((await confirm(order.id)).data).toBe('REJECTED');
    const row = await orderRow(order.id);
    expect(row).toMatchObject({ status: 'REJECTED', payment_status: 'PAID', pickup_token: null });
    expect((await paymentOf(order.id)).state).toBe('PAID');
    const { data: refunds } = await supabaseAdmin
      .from('refunds')
      .select('amount_paise, reason, state')
      .eq('order_id', order.id)
      .throwOnError();
    const { data: total } = await supabaseAdmin
      .from('orders')
      .select('total_paise')
      .eq('id', order.id)
      .single()
      .throwOnError();
    expect(refunds).toEqual([
      { amount_paise: total.total_paise, reason: 'LATE_PAYMENT', state: 'REQUESTED' },
    ]);
    expect(await journalsOf(order.id, 'REFUND_REQUESTED')).toHaveLength(1);
    expect(await eventsOf('order.rejected', { aggregateId: order.id })).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({ reason: 'STOCK_UNAVAILABLE_AFTER_PAYMENT' }),
      }),
    ]);
    expect(await stockOf(TRACKED)).toBe(0);
  });

  it('a late two-line payment whose second line is sold out gives the first line back', async () => {
    await setStock(TRACKED, 3);
    const brownie = menuItem('Chocolate Brownie');
    await supabaseAdmin
      .from('menu_items')
      .update({ stock_quantity: 1 })
      .eq('id', brownie.id)
      .throwOnError();
    try {
      const order = await checkout(customer1, [
        { menuItemId: menuItem(TRACKED).id, quantity: 1 },
        { menuItemId: brownie.id, quantity: 1 },
      ]);
      await abandon(order.id);
      await checkout(customer2, [{ menuItemId: brownie.id, quantity: 1 }]);
      expect((await confirm(order.id)).data).toBe('REJECTED');
      expect(await stockOf(TRACKED)).toBe(3);
      const { data: lines } = await supabaseAdmin
        .from('order_items')
        .select('reserved_quantity')
        .eq('order_id', order.id)
        .throwOnError();
      expect(lines.every((line) => line.reserved_quantity === 0)).toBe(true);
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ stock_quantity: null })
        .eq('id', brownie.id)
        .throwOnError();
    }
  });

  it.each([
    ['ALL', UNTRACKED, true, 'AWAITING_ACCEPTANCE'],
    ['LIMITED_ITEMS', TRACKED, true, 'AWAITING_ACCEPTANCE'],
    ['LIMITED_ITEMS', UNTRACKED, true, 'PLACED'],
    ['AUTO', TRACKED, true, 'PLACED'],
    ['ALL', TRACKED, false, 'PLACED'],
  ] as const)('acceptance mode %s, %s, flag on %s: %s', async (mode, item, enabled, expected) => {
    await supabaseAdmin
      .from('stores')
      .update({ acceptance_mode: mode })
      .eq('id', storeId)
      .throwOnError();
    const order = await checkout(customer1, one(item));
    expect((await confirm(order.id, { acceptance: enabled })).data).toBe(expected);
    const row = await orderRow(order.id);
    expect(row.acceptance_deadline !== null).toBe(expected === 'AWAITING_ACCEPTANCE');
    // Visible to the store either way, so it has its token.
    expect(row.pickup_token).not.toBeNull();
    const type = expected === 'PLACED' ? 'order.placed' : 'order.awaiting_acceptance';
    expect(await eventsOf(type, { aggregateId: order.id })).toHaveLength(1);
  });

  it('a failed payment keeps the order waiting; the retry that pays places it; failed after paid changes nothing', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    const payment = await paymentOf(order.id);
    const fail = () =>
      supabaseAdmin
        .rpc('mark_payment_failed', {
          p_order_id: order.id,
          p_gateway_order_id: payment.gateway_order_id,
        })
        .throwOnError();
    expect((await fail()).data).toBe(true);
    expect((await fail()).data).toBe(false);
    expect((await paymentOf(order.id)).state).toBe('FAILED');
    expect((await orderRow(order.id)).status).toBe('PENDING_PAYMENT');
    expect((await confirm(order.id)).data).toBe('PLACED');
    expect((await fail()).data).toBe(false);
    expect((await paymentOf(order.id)).state).toBe('PAID');
    expect(await eventsOf('payment.failed', { aggregateId: payment.id })).toHaveLength(1);
  });
});

describe('POST /api/orders/:id/payment/confirm', () => {
  const confirmRoute = (user: TestUser, orderId: string) =>
    api().post(`/api/orders/${orderId}/payment/confirm`).set(auth(user.token));

  it("is 404 for someone else's order and for an id that is not one", async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    expectError(await confirmRoute(customer2, order.id), 404, 'NOT_FOUND');
    expectError(await confirmRoute(customer1, 'not-a-uuid'), 404, 'NOT_FOUND');
    expect((await orderRow(order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('answers what the provider says: pending 409, failed 200 still waiting, paid 200 placed, then the same order', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    const pending = await confirmRoute(customer1, order.id);
    expectError(pending, 409, 'PAYMENT_NOT_COMPLETED');

    await setFake(order.id, 'FAILED');
    const failed = await confirmRoute(customer1, order.id);
    expect(failed.status).toBe(200);
    expect(failed.body.order).toMatchObject({
      status: 'PENDING_PAYMENT',
      payment: { state: 'FAILED' },
    });

    await setFake(order.id, 'PAID');
    const paid = await confirmRoute(customer1, order.id);
    expect(paid.status).toBe(200);
    expect(paid.body.order).toMatchObject({
      status: 'PLACED',
      paymentStatus: 'PAID',
      payment: { state: 'PAID', provider: 'fake' },
      holdExpiresAt: null,
      refunds: [],
    });
    expect(paid.body.order.pickup.token).toEqual(expect.any(String));
    // The page shows the answer before it reads the order again: its cancel offer is the detail's, never missing.
    expect(paid.body.order).toHaveProperty('cancel');
    const detail = await api().get(`/api/orders/${order.id}`).set(auth(customer1.token));
    expect(paid.body.order.cancel).toEqual(detail.body.order.cancel);

    const again = await confirmRoute(customer1, order.id);
    expect(again.status).toBe(200);
    expect(again.body.order.status).toBe('PLACED');
    const payment = await paymentOf(order.id);
    expect(await eventsOf('payment.confirmed', { aggregateId: payment.id })).toHaveLength(1);
  });

  // The payment is settled by then: a cancel offer that cannot be read must not turn its answer into an error.
  it('answers the placed order without a cancel offer when the offer cannot be read', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    await setFake(order.id, 'PAID');
    const spy = vi
      .spyOn(orderService, 'customerCancel')
      .mockRejectedValueOnce(new Error('read failed'));
    try {
      const res = await confirmRoute(customer1, order.id);
      expect(res.status).toBe(200);
      expect(res.body.order.status).toBe('PLACED');
      // Missing, not null: null would say they may not cancel, and the page keeps what it had until it reads again.
      expect(res.body.order).not.toHaveProperty('cancel');
    } finally {
      spy.mockRestore();
    }
  });

  it('is 409 CHECKOUT_EXPIRED once the hold is gone with nothing paid', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    await abandon(order.id);
    expectError(await confirmRoute(customer1, order.id), 409, 'CHECKOUT_EXPIRED');
  });

  it('a payment that lands after the hold went still places the order (the stock is there)', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    await abandon(order.id);
    await setFake(order.id, 'PAID');
    const res = await confirmRoute(customer1, order.id);
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('PLACED');
  });

  it('a payment that lands after the store was suspended is still confirmed, never left charged and unplaced', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    await setFake(order.id, 'PAID');
    await supabaseAdmin
      .from('stores')
      .update({ status: 'SUSPENDED' })
      .eq('id', storeId)
      .throwOnError();
    try {
      const res = await confirmRoute(customer1, order.id);
      expect(res.status).toBe(200);
      expect(res.body.order.status).toBe('PLACED');
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ status: 'ACTIVE' })
        .eq('id', storeId)
        .throwOnError();
    }
  });

  it('races the provider webhook: one confirmation either way', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    await setFake(order.id, 'PAID');
    const [route] = await Promise.all([
      confirmRoute(customer1, order.id),
      confirmPaidOrder(order.id, SYSTEM_CONTEXT),
      confirmPaidOrder(order.id, SYSTEM_CONTEXT),
    ]);
    expect(route.status).toBe(200);
    const payment = await paymentOf(order.id);
    expect(await eventsOf('payment.confirmed', { aggregateId: payment.id })).toHaveLength(1);
    expect(await journalsOf(order.id, 'PAYMENT_CONFIRMED')).toHaveLength(1);
  });
});

describe('POST /api/orders/:id/payment/session', () => {
  const session = (user: TestUser, orderId: string) =>
    api().post(`/api/orders/${orderId}/payment/session`).set(auth(user.token));

  it('gives the same provider order again after a failed attempt, and none once paid or let go', async () => {
    const order = await checkout(customer1, one(UNTRACKED));
    const { gateway_order_id: first } = await paymentOf(order.id);
    await setFake(order.id, 'FAILED');
    const again = await session(customer1, order.id);
    expect(again.status).toBe(200);
    expect(again.body.payment.session.url).toBe(`/api/fake-gateway/${first}`);
    expectError(await session(customer2, order.id), 404, 'NOT_FOUND');

    await setFake(order.id, 'PAID');
    await api().post(`/api/orders/${order.id}/payment/confirm`).set(auth(customer1.token));
    const paid = await session(customer1, order.id);
    expect(paid.status).toBe(200);
    expect(paid.body.payment).toBeNull();

    const other = await checkout(customer1, one(UNTRACKED));
    await abandon(other.id);
    expectError(await session(customer1, other.id), 409, 'CHECKOUT_EXPIRED');
  });
});

// Before the walk below: a collected order holds the customer's money until settlement posts ORDER_SETTLED (P5 PR 18),
// so it would be flagged here until then.
it('leaves the ledger whole after every money function above', async () => {
  const { data } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
  expect(data).toEqual([]);
});

describe('the paid lifecycle', () => {
  it('checkout → pay → confirm → start → ready → collect, each step its event with the caller', async () => {
    const requestId = `walk-${randomUUID().slice(0, 8)}`;
    const res = await api()
      .post('/api/checkout')
      .set(auth(customer1.token))
      .set('x-request-id', requestId)
      .send({
        storeId,
        items: one(UNTRACKED),
        idempotencyKey: randomUUID(),
        policyVersion: 0,
        customerPhone: '9876543210',
      });
    const orderId = res.body.order.id as string;
    // The fake's own page, as the customer's browser posts it: 303 back to the order.
    const gatewayOrderId = (await paymentOf(orderId)).gateway_order_id;
    const page = await api().post(`/api/fake-gateway/${gatewayOrderId}/pay`);
    expect(page.status).toBe(303);
    expect(page.headers.location).toMatch(new RegExp(`/orders/${orderId}$`));

    const confirmed = await api()
      .post(`/api/orders/${orderId}/payment/confirm`)
      .set(auth(customer1.token))
      .set('x-request-id', requestId);
    expect(confirmed.body.order.status).toBe('PLACED');
    for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
      expect((await moveStatus(orderId, status)).status).toBe(200);

    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('type, actor, request_id')
      .or(`aggregate_id.eq.${orderId},payload->>orderId.eq.${orderId}`)
      .order('occurred_at')
      .throwOnError();
    expect(events.map((event) => event.type)).toEqual([
      'order.checkout_started',
      'payment.created',
      'payment.confirmed',
      'order.placed',
      'order.preparing',
      'order.ready',
      'order.collected',
    ]);
    // The customer's own steps carry their request id and their id as the actor.
    for (const event of events.slice(0, 4)) {
      expect(event.request_id).toBe(requestId);
      expect(event.actor).toMatchObject({ type: 'USER', id: customer1.id });
    }
  });
});
