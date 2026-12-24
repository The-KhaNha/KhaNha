// The customer cancelling their own order (POST /api/orders/:id/cancel): under the terms the order was placed with,
// only while they allow it, only the customer, and never over a move the café made meanwhile.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import type { Json } from '../../src/types/database';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError, testAuthMatrix } from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  moveStatus,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';
import { useFlag } from '../setup/flags';

useOrdersFixture();

const ITEM = 'Blueberry Muffin';
const cancel = (id: string, token = customer1.token) =>
  api().post(`/api/orders/${id}/cancel`).set(auth(token));
const detail = async (id: string, token = customer1.token) =>
  (await api().get(`/api/orders/${id}`).set(auth(token))).body.order;

async function setStock(stock_quantity: number | null) {
  await supabaseAdmin
    .from('menu_items')
    .update({ stock_quantity })
    .eq('id', menuItem(ITEM).id)
    .throwOnError();
}

async function stock() {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .select('stock_quantity')
    .eq('id', menuItem(ITEM).id)
    .single()
    .throwOnError();
  return data.stock_quantity;
}

async function place(quantity = 2): Promise<string> {
  const res = await placeOrder(customer1, {
    items: [{ menuItemId: menuItem(ITEM).id, quantity }],
  });
  expect(res.status).toBe(201);
  return res.body.order.id as string;
}

async function setMinutes(standard_cancel_minutes: number) {
  await supabaseAdmin
    .from('site_settings')
    .update({ standard_cancel_minutes })
    .eq('id', true)
    .throwOnError();
  invalidate();
}

/** The order as if it had been placed and paid `seconds` ago: its free minutes count from paying. */
async function age(id: string, seconds: number) {
  const then = new Date(Date.now() - seconds * 1000).toISOString();
  await supabaseAdmin
    .from('orders')
    .update({ created_at: then, paid_at: then })
    .eq('id', id)
    .throwOnError();
}

async function cancelledEvents(id: string) {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('actor')
    .eq('aggregate_id', id)
    .eq('type', 'order.cancelled')
    .throwOnError();
  return data;
}

let minutesBefore: number;
// The customer's cancel by the policy waits for this flag (off by default since /break, 23 December 2026).
useFlag('cancellation_by_customer', true);

beforeAll(async () => {
  const { data } = await supabaseAdmin
    .from('site_settings')
    .select('standard_cancel_minutes')
    .single()
    .throwOnError();
  minutesBefore = data.standard_cancel_minutes;
  await setMinutes(1);
  await setStock(5);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await setMinutes(1);
  await setStock(5);
});
afterAll(() => setMinutes(minutesBefore));

testAuthMatrix('POST /api/orders/:id/cancel', (http) =>
  http.post(`/api/orders/${randomUUID()}/cancel`),
);

describe('POST /api/orders/:id/cancel', () => {
  it('cancels within the free minute: stock back once, one event by the customer, a repeat changes nothing', async () => {
    const id = await place();
    expect(await stock()).toBe(3);
    const before = await detail(id);
    const { data: paid } = await supabaseAdmin
      .from('orders')
      .select('paid_at')
      .eq('id', id)
      .single()
      .throwOnError();
    expect(Date.parse(before.cancel.until) - Date.parse(paid.paid_at ?? '')).toBe(60_000);

    const res = await cancel(id);
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ id, status: 'CANCELLED' });
    expect(await stock()).toBe(5);

    const again = await cancel(id);
    expect(again.status).toBe(200);
    expect(await stock()).toBe(5);
    expect(await cancelledEvents(id)).toEqual([
      { actor: expect.objectContaining({ id: customer1.id }) },
    ]);

    const after = await detail(id);
    expect(after.cancel).toBeNull();
    expect(after.timeline.at(-1)).toMatchObject({ type: 'cancelled', by: 'you' });
  });

  it('two taps at once put the stock back once', async () => {
    const id = await place();
    const both = await Promise.all([cancel(id), cancel(id)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await stock()).toBe(5);
    expect(await cancelledEvents(id)).toHaveLength(1);
  });

  // /break, 23 December 2026: the flag was never read, so customers cancelled paid orders by the policy while it was
  // off. Off: nothing offered, the cancel refused, nothing refunded.
  it('with cancellation_by_customer off, the policy cancel is offered nowhere and refused', async () => {
    const id = await place();
    const flag = (enabled: boolean) =>
      supabaseAdmin
        .from('feature_flags')
        .update({ enabled })
        .eq('key', 'cancellation_by_customer')
        .throwOnError()
        .then(() => invalidate());
    await flag(false);
    try {
      expect((await detail(id)).cancel).toBeNull();
      expectError(await cancel(id), 409, 'NOT_CANCELLABLE');
      expect((await detail(id)).status).toBe('PLACED');
    } finally {
      await flag(true);
    }
    expect((await cancel(id)).status).toBe(200);
  });

  it("a cancellation_by_customer rule by role reads the owner's own role", async () => {
    // Checkout takes any account; the flag judged a fixed CUSTOMER, so a rule naming the owner's role refused them
    // (review of PR 348).
    const setRole = (role: 'CUSTOMER' | 'STAFF') =>
      supabaseAdmin.from('profiles').update({ role }).eq('id', customer2.id).throwOnError();
    const rules = (value: NonNullable<Json>) =>
      supabaseAdmin
        .from('feature_flags')
        .update({ rules: value })
        .eq('key', 'cancellation_by_customer')
        .throwOnError()
        .then(() => invalidate());
    const { data: was } = await supabaseAdmin
      .from('feature_flags')
      .select('rules')
      .eq('key', 'cancellation_by_customer')
      .single()
      .throwOnError();
    await setRole('STAFF');
    await rules({ roles: ['STAFF'] });
    try {
      const res = await placeOrder(customer2, {
        items: [{ menuItemId: menuItem(ITEM).id, quantity: 1 }],
      });
      expect(res.status).toBe(201);
      const id = res.body.order.id as string;
      expect((await detail(id, customer2.token)).cancel).not.toBeNull();
      expect((await cancel(id, customer2.token)).status).toBe(200);
    } finally {
      await rules(was.rules ?? {});
      await setRole('CUSTOMER');
    }
  });

  it('409 NOT_CANCELLABLE once the free minute is over, and the order page offers nothing', async () => {
    const id = await place();
    await age(id, 61);
    expect((await detail(id)).cancel).toBeNull();
    expectError(await cancel(id), 409, 'NOT_CANCELLABLE');
    expect(await stock()).toBe(3);
  });

  it('keeps the minutes it was placed under when an admin changes them', async () => {
    await setMinutes(10);
    const generous = await place(1);
    await setMinutes(1);
    const short = await place(1);
    await setMinutes(10);
    await Promise.all([age(generous, 300), age(short, 300)]);
    expect((await cancel(generous)).status).toBe(200);
    expectError(await cancel(short), 409, 'NOT_CANCELLABLE');
  });

  it('409 once the café has started it, in time or not', async () => {
    const id = await place();
    expect((await moveStatus(id, 'PREPARING')).status).toBe(200);
    expect((await detail(id)).cancel).toBeNull();
    expectError(await cancel(id), 409, 'NOT_CANCELLABLE');
  });

  it('409 when the café starts it between the check and the cancel: never both', async () => {
    const id = await place();
    const real = supabaseAdmin.rpc.bind(supabaseAdmin);
    const move = (next: 'PREPARING') =>
      real('update_order_status', {
        p_order_id: id,
        p_next_status: next,
        p_from_statuses: ['PLACED'],
      }).throwOnError();
    vi.spyOn(supabaseAdmin, 'rpc').mockImplementation(((fn: string, args: never) => {
      const call = () => real(fn as 'cancel_order', args);
      if (fn !== 'cancel_order') return call();
      return { throwOnError: async () => (await move('PREPARING'), call().throwOnError()) };
    }) as never);
    expectError(await cancel(id), 409, 'NOT_CANCELLABLE');
    expect((await detail(id)).status).toBe('PREPARING');
    expect(await stock()).toBe(3);
  });

  it('404 for another customer, the café’s own staff, and an id that is no order', async () => {
    const id = await place();
    expectError(await cancel(id, customer2.token), 404, 'NOT_FOUND');
    expectError(await cancel(id, staff.token), 404, 'NOT_FOUND');
    expectError(await cancel('nope'), 404, 'NOT_FOUND');
    // Staff read the order, but are never offered the customer's cancel.
    const asStaff = await api().get(`/api/stores/${storeId}/orders/${id}`).set(auth(staff.token));
    expect(asStaff.body.order.cancel).toBeNull();
    expect(await stock()).toBe(3);
  });

  // P5: every order is paid online, and cancel_order refunds what was paid in the same transaction.
  it('refunds the whole payment to the customer, with the ledger whole, and refuses an order that kept no terms', async () => {
    const id = await place(1);
    expect((await cancel(id)).status).toBe(200);
    expect((await cancel(id)).status).toBe(200);
    const { data: refunds } = await supabaseAdmin
      .from('refunds')
      .select('amount_paise, reason, state, order:orders!inner (total_paise)')
      .eq('order_id', id)
      .throwOnError();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ reason: 'CUSTOMER_CANCELLED', state: 'REQUESTED' });
    expect(refunds[0]?.amount_paise).toBe(refunds[0]?.order.total_paise);
    expect((await detail(id)).refunds).toEqual([
      expect.objectContaining({ reason: 'CUSTOMER_CANCELLED', state: 'REQUESTED' }),
    ]);
    const { data: integrity } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
    expect(integrity).toEqual([]);

    const old = await place(1);
    await supabaseAdmin
      .from('orders')
      .update({ policy_snapshot: null })
      .eq('id', old)
      .throwOnError();
    expectError(await cancel(old), 409, 'NOT_CANCELLABLE');
  });
});
