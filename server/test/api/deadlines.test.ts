// P5 PR 18 (P5.9, P5.6): the promise, the breach, the pickup window and settlement. READY starts the counter's clock;
// the two sweeps (detect_sla_breaches, expire_pickup_windows) run with an injected clock, twice, and act once; the
// store's share settles exactly once, at COLLECTED or EXPIRED, on what is left after refunds, split by the order's
// commission; a late order's customer cancels for a full refund whatever the policy says; an order with no payment
// moves status only. ledger_integrity() stays empty throughout. Destructive: local only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { localExec } from '../setup/helpers';
import {
  auth,
  customer1,
  menuItem,
  moveStatus,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';
import { useFlag } from '../setup/flags';

useOrdersFixture();

const ITEM = 'Cold Coffee';
const COMMISSION_BPS = 1000;
const MINUTE = 60 * 1000;

async function place(): Promise<{ id: string; total: number }> {
  const res = await placeOrder(customer1, {
    items: [{ menuItemId: menuItem(ITEM).id, quantity: 2 }],
  });
  expect(res.status).toBe(201);
  const { data } = await supabaseAdmin
    .from('orders')
    .select('total_paise')
    .eq('id', res.body.order.id)
    .single()
    .throwOnError();
  return { id: res.body.order.id as string, total: data.total_paise };
}
async function move(id: string, ...statuses: ('PREPARING' | 'READY' | 'COLLECTED')[]) {
  for (const status of statuses) {
    const res = await moveStatus(id, status);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
}
async function row(id: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('status, ready_at, pickup_deadline, settled_at, sla_breached_at, sla_deadline')
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}
/** The order's ORDER_SETTLED postings, as [account, direction, paise] per entry. */
async function settledLines(id: string) {
  const { data } = await supabaseAdmin
    .from('ledger_transactions')
    .select(
      'ledger_entries (direction, amount_paise, account:ledger_accounts!inner (type, store_id))',
    )
    .eq('order_id', id)
    .eq('kind', 'ORDER_SETTLED')
    .throwOnError();
  return data.map((t) =>
    t.ledger_entries
      .map((e) => [e.account.type, e.direction, e.amount_paise] as const)
      .sort((a, b) => a[0].localeCompare(b[0])),
  );
}
const split = (held: number) => {
  const commission = Math.round((held * COMMISSION_BPS) / 10000);
  return [
    ['CUSTOMER_FUNDS', 'DEBIT', held],
    ['PLATFORM_REVENUE', 'CREDIT', commission],
    ['VENDOR_PAYABLE', 'CREDIT', held - commission],
  ];
};
async function events(id: string, type: string) {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('actor, payload')
    .eq('aggregate_id', id)
    .eq('type', type)
    .throwOnError();
  return data;
}
async function integrity() {
  const { data } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
  return data;
}
const sweep = async (fn: 'detect_sla_breaches' | 'expire_pickup_windows', now: Date) => {
  const { data } = await supabaseAdmin
    .rpc(fn, { p_now: now.toISOString(), p_limit: 500 })
    .throwOnError();
  return data;
};
const at = (iso: string | null, offsetMs: number) => new Date(Date.parse(iso ?? '') + offsetMs);
const detail = async (id: string) =>
  (await api().get(`/api/orders/${id}`).set(auth(customer1.token))).body;

// The customer's cancel by the policy waits for this flag (off by default since /break, 23 December 2026).
useFlag('cancellation_by_customer', true);

beforeAll(() => {
  // Snapshotted at payment (confirm_payment), so set before any order here is paid.
  localExec(`update public.stores set commission_bps = ${COMMISSION_BPS} where id = '${storeId}'`);
  invalidate();
});
afterAll(() => {
  localExec(
    `update public.stores set commission_bps = null, pickup_window_minutes = 30 where id = '${storeId}'`,
  );
  invalidate();
});

describe('READY starts the counter clock', () => {
  it("records ready_at and a deadline of the store's pickup window, and a repeat keeps the first", async () => {
    localExec(`update public.stores set pickup_window_minutes = 45 where id = '${storeId}'`);
    const order = await place();
    await move(order.id, 'PREPARING', 'READY');
    const first = await row(order.id);
    expect(first.ready_at).not.toBeNull();
    expect(Date.parse(first.pickup_deadline ?? '') - Date.parse(first.ready_at ?? '')).toBe(
      45 * MINUTE,
    );
    await move(order.id, 'READY');
    expect(await row(order.id)).toMatchObject({
      ready_at: first.ready_at,
      pickup_deadline: first.pickup_deadline,
    });

    const { order: dto } = await detail(order.id);
    expect(dto).toMatchObject({
      readyAt: new Date(first.ready_at ?? '').toISOString(),
      pickupDeadline: new Date(first.pickup_deadline ?? '').toISOString(),
      slaBreachedAt: null,
    });
    expect(dto.promisedReadyAt).toBe(dto.estimatedReadyAt);
    localExec(`update public.stores set pickup_window_minutes = 30 where id = '${storeId}'`);
  });
});

describe('settlement', () => {
  it('pays the store its share less commission when the order is collected, once', async () => {
    const order = await place();
    await move(order.id, 'PREPARING', 'READY', 'COLLECTED');
    expect(await settledLines(order.id)).toEqual([split(order.total)]);
    expect((await row(order.id)).settled_at).not.toBeNull();
    await move(order.id, 'COLLECTED');
    expect(await settledLines(order.id)).toHaveLength(1);
    expect(await integrity()).toEqual([]);
  });

  it('pays on what is left after a partial refund', async () => {
    const order = await place();
    await move(order.id, 'PREPARING', 'READY');
    const refund = Math.floor(order.total / 3);
    await supabaseAdmin
      .rpc('request_refund', {
        p_order_id: order.id,
        p_amount_paise: refund,
        p_reason: 'STOCK_UNAVAILABLE',
      })
      .throwOnError();
    await move(order.id, 'COLLECTED');
    expect(await settledLines(order.id)).toEqual([split(order.total - refund)]);
    expect(await integrity()).toEqual([]);
  });

  it('moves no money for an order with no payment, and refunds nothing when one is cancelled', async () => {
    const legacy = (status: 'READY' | 'PLACED') => ({
      user_id: customer1.id,
      store_id: storeId,
      store_name: 'Legacy',
      customer_name: 'Test',
      total_paise: 5000,
      estimated_ready_at: new Date().toISOString(),
      status,
    });
    const { data } = await supabaseAdmin
      .from('orders')
      .insert([legacy('READY'), legacy('PLACED')])
      .select('id, status')
      .throwOnError();
    const ready = data.find((o) => o.status === 'READY')?.id ?? '';
    const placed = data.find((o) => o.status === 'PLACED')?.id ?? '';
    await move(ready, 'COLLECTED');
    const res = await api()
      .post(`/api/stores/${storeId}/orders/${placed}/cancel`)
      .set(auth(staff.token))
      .send({ reason: 'TOO_BUSY' });
    expect(res.status).toBe(200);
    const { data: posted } = await supabaseAdmin
      .from('ledger_transactions')
      .select('id')
      .in('order_id', [ready, placed])
      .throwOnError();
    expect(posted).toEqual([]);
    const { data: refunds } = await supabaseAdmin
      .from('refunds')
      .select('id')
      .in('order_id', [ready, placed])
      .throwOnError();
    expect(refunds).toEqual([]);
    expect((await row(ready)).settled_at).not.toBeNull();
    expect(await integrity()).toEqual([]);
  });
});

describe('expire_pickup_windows', () => {
  it('expires a READY order past its deadline once, settles it, and a late collection credits nothing more', async () => {
    const order = await place();
    await move(order.id, 'PREPARING', 'READY');
    const { pickup_deadline: deadline } = await row(order.id);

    expect(await sweep('expire_pickup_windows', at(deadline, -MINUTE))).toBe(0);
    expect((await row(order.id)).status).toBe('READY');

    expect(await sweep('expire_pickup_windows', at(deadline, MINUTE))).toBeGreaterThanOrEqual(1);
    expect(await sweep('expire_pickup_windows', at(deadline, MINUTE))).toBe(0);
    expect((await row(order.id)).status).toBe('EXPIRED');
    expect(await events(order.id, 'order.expired')).toEqual([
      expect.objectContaining({ actor: { type: 'SCHEDULER' } }),
    ]);
    expect(await settledLines(order.id)).toEqual([split(order.total)]);
    expect(await integrity()).toEqual([]);

    // Collected late: COLLECTED, and the store is not credited a second time.
    await move(order.id, 'COLLECTED');
    expect((await row(order.id)).status).toBe('COLLECTED');
    expect(await settledLines(order.id)).toEqual([split(order.total)]);
    expect(await integrity()).toEqual([]);
  });
});

describe('detect_sla_breaches', () => {
  it('flags a PLACED or PREPARING order past its sla_deadline once, and never a READY one', async () => {
    const late = await place();
    const ready = await place();
    await move(ready.id, 'PREPARING', 'READY');
    const { sla_deadline: deadline } = await row(late.id);
    expect(deadline).not.toBeNull();

    expect(await sweep('detect_sla_breaches', at(deadline, -MINUTE))).toBe(0);
    expect((await row(late.id)).sla_breached_at).toBeNull();

    const now = at(deadline, MINUTE);
    expect(await sweep('detect_sla_breaches', now)).toBeGreaterThanOrEqual(1);
    expect(await sweep('detect_sla_breaches', now)).toBe(0);
    expect(Date.parse((await row(late.id)).sla_breached_at ?? '')).toBe(now.getTime());
    expect(await events(late.id, 'order.sla_breached')).toEqual([
      { actor: { type: 'SCHEDULER' }, payload: expect.objectContaining({ status: 'PLACED' }) },
    ]);
    expect((await detail(late.id)).order.slaBreachedAt).toBe(now.toISOString());
    expect((await row(ready.id)).sla_breached_at).toBeNull();
  });

  it('lets the customer of a late order cancel for a full refund where the policy would refuse', async () => {
    const order = await place();
    await move(order.id, 'PREPARING');
    // STANDARD (the default policy) refuses a cancel once the café started.
    expect((await detail(order.id)).order.cancel).toBeNull();
    const { sla_deadline: deadline } = await row(order.id);
    await sweep('detect_sla_breaches', at(deadline, MINUTE));
    expect((await detail(order.id)).order.cancel).toMatchObject({ refundPercent: 100 });

    const res = await api().post(`/api/orders/${order.id}/cancel`).set(auth(customer1.token));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { data: refunds } = await supabaseAdmin
      .from('refunds')
      .select('amount_paise, reason')
      .eq('order_id', order.id)
      .throwOnError();
    expect(refunds).toEqual([{ amount_paise: order.total, reason: 'SLA_BREACH' }]);
    expect(await integrity()).toEqual([]);
  });

  it('cancel_order refunds a late order in full whatever percentage it is sent', async () => {
    const order = await place();
    const { sla_deadline: deadline } = await row(order.id);
    await sweep('detect_sla_breaches', at(deadline, MINUTE));
    await supabaseAdmin
      .rpc('cancel_order', {
        p_order_id: order.id,
        p_expected_status: 'PLACED',
        p_by: 'CUSTOMER',
        p_refund_percent: 0,
      })
      .throwOnError();
    const { data: refunds } = await supabaseAdmin
      .from('refunds')
      .select('amount_paise')
      .eq('order_id', order.id)
      .throwOnError();
    expect(refunds).toEqual([{ amount_paise: order.total }]);
    expect(await integrity()).toEqual([]);
  });
});
