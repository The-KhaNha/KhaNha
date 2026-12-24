// P5 PR 16 (P5.8, P5.7): cancel_order's rest. The store cancels with a reason, always refunding in full; the customer
// by the terms they paid under, also before the store accepted; stock goes back only before PREPARING; a fee kept is
// posted to the ledger (dormant while the site's maximum fee is 0, so tested at a raised one). Destructive: local only.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  deleteOrders,
  deleteTestUser,
  expectError,
  localExec,
  type TestUser,
} from '../setup/helpers';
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
let manager: TestUser;

const storeCancel = (id: string, body?: object) => {
  const req = api().post(`/api/stores/${storeId}/orders/${id}/cancel`).set(auth(staff.token));
  return body === undefined ? req : req.send(body);
};
const customerCancel = (id: string, token = customer1.token) =>
  api().post(`/api/orders/${id}/cancel`).set(auth(token));
const detail = async (id: string) =>
  (await api().get(`/api/orders/${id}`).set(auth(customer1.token))).body.order;

async function place(quantity = 1): Promise<{ id: string; total: number }> {
  const res = await placeOrder(customer1, { items: [{ menuItemId: menuItem(ITEM).id, quantity }] });
  expect(res.status).toBe(201);
  const { data } = await supabaseAdmin
    .from('orders')
    .select('total_paise')
    .eq('id', res.body.order.id)
    .single()
    .throwOnError();
  return { id: res.body.order.id as string, total: data.total_paise };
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
async function refundsOf(id: string) {
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('amount_paise, reason')
    .eq('order_id', id)
    .throwOnError();
  return data;
}
async function feeLines(id: string) {
  const { data } = await supabaseAdmin
    .from('ledger_transactions')
    .select(
      'ledger_entries (direction, amount_paise, account:ledger_accounts!inner (type, store_id))',
    )
    .eq('order_id', id)
    .eq('kind', 'CANCELLATION_FEE')
    .throwOnError();
  return data.flatMap((t) =>
    t.ledger_entries.map((e) => [e.account.type, e.direction, e.amount_paise] as const),
  );
}
async function integrity() {
  const { data } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
  return data;
}
const setSite = async (update: { max_cancellation_fee_percent?: number }) => {
  await supabaseAdmin.from('site_settings').update(update).eq('id', true).throwOnError();
  invalidate();
};
const setPolicy = async (body: object) => {
  const res = await api()
    .put(`/api/stores/${storeId}/cancellation-policy`)
    .set(auth(manager.token))
    .send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  invalidate();
};
/**
 * Back to the default policy (version 0, no row), as checkout-holds.test.ts leaves it: the seed does not reset policies,
 * and the other files check out under version 0. The orders that agreed to a version go first.
 */
async function restoreDefaultPolicy() {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('id')
    .eq('store_id', storeId)
    .not('cancellation_policy_id', 'is', null)
    .throwOnError();
  await deleteOrders(
    'id',
    data.map((row) => row.id),
  );
  localExec(`delete from public.cancellation_policies where store_id = '${storeId}'`);
  invalidate();
}
const setStock = (n: number) =>
  supabaseAdmin
    .from('menu_items')
    .update({ stock_quantity: n })
    .eq('id', menuItem(ITEM).id)
    .throwOnError();

// The customer's cancel by the policy waits for this flag (off by default since /break, 23 December 2026).
useFlag('cancellation_by_customer', true);

beforeAll(async () => {
  manager = await createStoreMember(storeId, 'MANAGER');
  await setStock(20);
});
afterEach(async () => {
  await setStock(20);
});
afterAll(async () => {
  await setSite({ max_cancellation_fee_percent: 0 });
  await supabaseAdmin
    .from('stores')
    .update({ commission_bps: null })
    .eq('id', storeId)
    .throwOnError();
  await restoreDefaultPolicy();
  await deleteTestUser(manager);
});

describe("the store's cancel", () => {
  it('records the reason and the note, refunds the whole payment, and a repeat changes nothing', async () => {
    const { id, total } = await place();
    const res = await storeCancel(id, { reason: 'CLOSING', note: ' Kitchen closed early ' });
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: 'CANCELLED', statusReason: 'CLOSING' });
    expect(await refundsOf(id)).toEqual([{ amount_paise: total, reason: 'STORE_CANCELLED' }]);
    const { data: row } = await supabaseAdmin
      .from('orders')
      .select('status_note')
      .eq('id', id)
      .single()
      .throwOnError();
    expect(row.status_note).toBe('Kitchen closed early');

    expect((await storeCancel(id, { reason: 'OTHER' })).status).toBe(200);
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await integrity()).toEqual([]);
  });

  it('takes no body, as the client deployed before it sends none: the reason is OTHER', async () => {
    const { id } = await place();
    const res = await storeCancel(id);
    expect(res.status).toBe(200);
    expect(res.body.order.statusReason).toBe('OTHER');
  });

  it.each([
    { reason: 'CUSTOMER_CANCELLED' },
    { reason: 'ACCEPTANCE_TIMEOUT' },
    { note: 'x'.repeat(201) },
    { extra: 1 },
  ])('refuses %j (400)', async (body) => {
    const { id } = await place();
    expectError(await storeCancel(id, body), 400, 'VALIDATION_ERROR');
    expect((await detail(id)).status).toBe('PLACED');
  });

  it('gives the stock back while PLACED, not once it is PREPARING: the food is used', async () => {
    const before = await stock();
    const placed = await place(2);
    expect((await storeCancel(placed.id)).status).toBe(200);
    expect(await stock()).toBe(before);

    const cooking = await place(2);
    expect((await moveStatus(cooking.id, 'PREPARING')).status).toBe(200);
    expect((await storeCancel(cooking.id)).status).toBe(200);
    expect(await stock()).toBe(before! - 2);
    expect(await refundsOf(cooking.id)).toEqual([
      { amount_paise: cooking.total, reason: 'STORE_CANCELLED' },
    ]);
  });

  it('moves status and stock only for an order with no paid payment: no refund, no posting', async () => {
    const { data } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: customer1.id,
        store_id: storeId,
        store_name: 'Cancelling',
        customer_name: 'Test',
        total_paise: 10_000,
        estimated_ready_at: new Date().toISOString(),
        status: 'PLACED',
      })
      .select('id')
      .single()
      .throwOnError();
    expect((await storeCancel(data.id)).status).toBe(200);
    expect(await refundsOf(data.id)).toEqual([]);
    expect(await feeLines(data.id)).toEqual([]);
    expect(await integrity()).toEqual([]);
  });
});

describe("the customer's cancel", () => {
  it('shows the amount that comes back before the tap, and refunds exactly that', async () => {
    const { id, total } = await place();
    expect((await detail(id)).cancel).toMatchObject({ refundPercent: 100, refundPaise: total });
    expect((await customerCancel(id)).status).toBe(200);
    expect(await refundsOf(id)).toEqual([{ amount_paise: total, reason: 'CUSTOMER_CANCELLED' }]);
    expect((await detail(id)).statusReason).toBe('CUSTOMER_CANCELLED');
  });

  it('may cancel before the store accepted: always free, the stock back', async () => {
    const before = await stock();
    const { id, total } = await place(2);
    await supabaseAdmin
      .from('orders')
      .update({
        status: 'AWAITING_ACCEPTANCE',
        acceptance_deadline: new Date(Date.now() + 300_000).toISOString(),
      })
      .eq('id', id)
      .throwOnError();
    expect((await detail(id)).cancel).toMatchObject({ refundPercent: 100, refundPaise: total });
    expect((await customerCancel(id)).status).toBe(200);
    expect(await stock()).toBe(before);
    expect(await refundsOf(id)).toEqual([{ amount_paise: total, reason: 'CUSTOMER_CANCELLED' }]);
  });

  it('promises no refund amount for an order with no paid payment (placed through the retired place_order)', async () => {
    const placed = await place();
    const { data: kept } = await supabaseAdmin
      .from('orders')
      .select('policy_snapshot')
      .eq('id', placed.id)
      .single()
      .throwOnError();
    const { data } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: customer1.id,
        store_id: storeId,
        store_name: 'Cancelling',
        customer_name: 'Test',
        total_paise: 10_000,
        estimated_ready_at: new Date().toISOString(),
        status: 'PLACED',
        policy_snapshot: kept.policy_snapshot,
      })
      .select('id')
      .single()
      .throwOnError();
    // cancel_order refunds nothing without a payment: the quote must not promise any.
    expect((await detail(data.id)).cancel).toMatchObject({ refundPaise: 0 });
  });

  it("is 404 for another customer's order", async () => {
    const { id } = await place();
    expectError(await customerCancel(id, customer2.token), 404, 'NOT_FOUND');
  });
});

describe('a fee kept (the site maximum raised from 0)', () => {
  afterAll(async () => {
    await setSite({ max_cancellation_fee_percent: 0 });
    await supabaseAdmin
      .from('stores')
      .update({ commission_bps: null })
      .eq('id', storeId)
      .throwOnError();
    await restoreDefaultPolicy();
  });

  it('refunds the policy share and posts the rest: the store keeps it less commission, the platform the commission', async () => {
    await setSite({ max_cancellation_fee_percent: 50 });
    await supabaseAdmin
      .from('stores')
      .update({ commission_bps: 1000 })
      .eq('id', storeId)
      .throwOnError();
    await setPolicy({
      template: 'CUSTOM',
      rules: [
        { stage: 'PLACED', customerMayCancel: true, refundPercent: 50 },
        { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
      ],
    });
    const { id, total } = await place(2);
    const refund = Math.round(total / 2);
    const fee = total - refund;
    const commission = Math.round(fee / 10);
    expect((await detail(id)).cancel).toMatchObject({ refundPercent: 50, refundPaise: refund });

    expect((await customerCancel(id)).status).toBe(200);
    expect(await refundsOf(id)).toEqual([{ amount_paise: refund, reason: 'CUSTOMER_CANCELLED' }]);
    expect(await feeLines(id)).toEqual(
      expect.arrayContaining([
        ['CUSTOMER_FUNDS', 'DEBIT', fee],
        ['VENDOR_PAYABLE', 'CREDIT', fee - commission],
        ['PLATFORM_REVENUE', 'CREDIT', commission],
      ]),
    );
    expect(await integrity()).toEqual([]);

    // The store's cancel under the same policy is still 100%: it is the store's fault.
    const other = await place();
    expect((await storeCancel(other.id)).status).toBe(200);
    expect(await refundsOf(other.id)).toEqual([
      { amount_paise: other.total, reason: 'STORE_CANCELLED' },
    ]);
    expect(await feeLines(other.id)).toEqual([]);
  });

  it('refuses a cancel that would refund less than the customer was shown, and commits nothing', async () => {
    await setSite({ max_cancellation_fee_percent: 50 });
    await setPolicy({
      template: 'CUSTOM',
      rules: [
        { stage: 'PLACED', customerMayCancel: true, refundPercent: 50 },
        { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
      ],
    });
    const { id, total } = await place();
    expect((await detail(id)).cancel).toMatchObject({ refundPercent: 50 });
    const confirm = (body: object) =>
      api().post(`/api/orders/${id}/cancel`).set(auth(customer1.token)).send(body);

    // The page showed a full refund (an earlier free window): the fresh judgement gives half, so nothing is committed.
    expectError(await confirm({ refundPercent: 100 }), 409, 'CANCEL_TERMS_CHANGED');
    expect(await refundsOf(id)).toEqual([]);
    expect((await detail(id)).status).toBe('PLACED');
    expectError(await confirm({ refundPercent: 101 }), 400, 'VALIDATION_ERROR');
    expectError(await confirm({ refundPercent: 50, extra: true }), 400, 'VALIDATION_ERROR');

    // Confirming what it gives now goes through.
    expect((await confirm({ refundPercent: 50 })).status).toBe(200);
    expect(await refundsOf(id)).toEqual([
      { amount_paise: Math.round(total / 2), reason: 'CUSTOMER_CANCELLED' },
    ]);
    expect(await integrity()).toEqual([]);
  });

  it('a policy that keeps the whole amount creates no refund row and posts all of it as the fee', async () => {
    await setSite({ max_cancellation_fee_percent: 100 });
    await supabaseAdmin
      .from('stores')
      .update({ commission_bps: null })
      .eq('id', storeId)
      .throwOnError();
    await setPolicy({
      template: 'CUSTOM',
      rules: [
        { stage: 'PLACED', customerMayCancel: true, refundPercent: 0 },
        { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
      ],
    });
    const { id, total } = await place();
    expect((await customerCancel(id)).status).toBe(200);
    expect(await refundsOf(id)).toEqual([]);
    expect(await feeLines(id)).toEqual(
      expect.arrayContaining([
        ['CUSTOMER_FUNDS', 'DEBIT', total],
        ['VENDOR_PAYABLE', 'CREDIT', total],
      ]),
    );
    expect(await integrity()).toEqual([]);
  });
});

describe('cancel_order at the RPC', () => {
  const rpc = (id: string, expected: 'PLACED' | 'PREPARING' | null) =>
    supabaseAdmin.rpc('cancel_order', {
      p_order_id: id,
      p_expected_status: expected as 'PLACED',
      p_by: 'CUSTOMER',
      p_refund_percent: 100,
    });

  it('refuses a cancel judged on a status that moved since: the café started it', async () => {
    const { id } = await place();
    expect((await moveStatus(id, 'PREPARING')).status).toBe(200);
    const { error } = await rpc(id, 'PLACED');
    expect(error?.message).toBe('INVALID_STATUS_TRANSITION');
    expect(await refundsOf(id)).toEqual([]);
  });

  it('a cancel racing "start preparing": one of the two, never both', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { id } = await place();
      const [cancelRes, startRes] = await Promise.all([
        customerCancel(id),
        moveStatus(id, 'PREPARING'),
      ]);
      const { status } = await detail(id);
      if (status === 'CANCELLED') {
        expect([cancelRes.status, startRes.status]).toEqual([200, 409]);
        expect(await refundsOf(id)).toHaveLength(1);
      } else {
        expect(status).toBe('PREPARING');
        expect(cancelRes.status).toBe(409);
        expect(await refundsOf(id)).toEqual([]);
      }
    }
  });

  it('refuses an unknown order (NOT_FOUND)', async () => {
    const { error } = await rpc(randomUUID(), null);
    expect(error?.message).toBe('NOT_FOUND');
  });
});
