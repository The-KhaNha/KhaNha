// Local only: the analytics rollups (P7.1, P7 PR 06): rebuild_store_day and what marks a day dirty. Orders are inserted
// directly at chosen times. The every-minute cron sweep may run alongside, so a test rebuilds or sweeps itself and
// asserts the rows, never that a day is still marked.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { analyticsHandler } from '../../src/jobs/analytics';
import type { TablesInsert } from '../../src/types/database';
import { logger } from '../../src/utils/logger';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createTestUser,
  deleteOrders,
  deleteTestStores,
  localExec,
  resetSiteSettings,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
const store = { a: '', b: '' };
const item = { a: '', b: '', unsold: '' };
let brandId = '';
let customer: TestUser;
let other: TestUser;

/** A wall-clock time in the stores' zone (Asia/Kolkata). */
const ist = (day: string, time = '12:00') => `${day}T${time}:00+05:30`;

async function addItem(storeId: string) {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .insert({
      store_id: storeId,
      name: `Item ${randomUUID().slice(0, 8)}`,
      description: 'Test',
      category: 'Test',
      image_url: '/images/x.jpg',
      price_paise: 1000,
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

/** A paid, collected order of two of the store's item, ₹10 each, unless `extra` says otherwise. */
async function addOrder(paidAt: string, extra: Partial<TablesInsert<'orders'>> = {}, at = 'a') {
  const key = at as 'a' | 'b';
  const { data: order } = await supabaseAdmin
    .from('orders')
    .insert({
      user_id: customer.id,
      store_id: store[key],
      store_name: 'Analytics',
      customer_name: 'Test',
      total_paise: 2000,
      estimated_ready_at: paidAt,
      created_at: paidAt,
      paid_at: paidAt,
      payment_status: 'PAID',
      status: 'COLLECTED',
      commission_bps: 500,
      ...extra,
    })
    .select('id')
    .single()
    .throwOnError();
  await supabaseAdmin
    .from('order_items')
    .insert({
      order_id: order.id,
      line_number: 1,
      menu_item_id: item[key],
      name: 'Item',
      category: 'Test',
      quantity: 2,
      reserved_quantity: 0,
      unit_price_paise: 1000,
      base_unit_price_paise: 1000,
      line_total_paise: 2000,
    })
    .throwOnError();
  return order.id;
}

/** A refund asked for now, as request_refund leaves one (the API's role may only read payments and refunds). */
function refund(orderId: string, amount: number) {
  localExec(`with p as (
      insert into public.payments (order_id, provider, gateway_order_id, amount_paise, state)
      values ('${orderId}', 'fake', 'analytics-${orderId}', 2000, 'PAID') returning id
    )
    insert into public.refunds (order_id, payment_id, amount_paise, reason)
    select '${orderId}', id, ${amount}, 'STORE_CANCELLED' from p`);
}

async function rebuild(day: string, at = 'a') {
  await supabaseAdmin
    .rpc('rebuild_store_day', { p_store_id: store[at as 'a' | 'b'], p_date: day })
    .throwOnError();
}

async function rows(day: string, at = 'a') {
  const key = { store_id: store[at as 'a' | 'b'], business_date: day };
  const [daily, items, hours] = await Promise.all([
    supabaseAdmin.from('analytics_store_daily').select('*').match(key).throwOnError(),
    supabaseAdmin.from('analytics_item_daily').select('*').match(key).throwOnError(),
    supabaseAdmin
      .from('analytics_store_hourly')
      .select('*')
      .match(key)
      .order('hour')
      .throwOnError(),
  ]);
  return {
    // Without the clock: two rebuilds are otherwise identical.
    daily: daily.data[0] && { ...daily.data[0], rebuilt_at: undefined },
    items: items.data,
    hours: hours.data,
  };
}

const sweep = () => supabaseAdmin.rpc('rebuild_dirty_days', { p_limit: 100_000 }).throwOnError();

beforeAll(async () => {
  await resetSiteSettings();
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Analytics', slug: `analytics-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  for (const key of ['a', 'b'] as const) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `Analytics ${key}`,
        slug: `analytics-${key}-${tag}`,
        brand_id: brandId,
        status: 'ACTIVE',
        is_open: true,
        tagline: 'Test',
        description: 'A store for analytics.test.ts',
      })
      .select('id')
      .single()
      .throwOnError();
    store[key] = data.id;
    item[key] = await addItem(data.id);
  }
  [customer, other] = await Promise.all([createTestUser(), createTestUser()]);
});

afterEach(async () => {
  const stores = [store.a, store.b];
  await deleteOrders('store_id', stores);
  for (const table of [
    'analytics_dirty',
    'analytics_store_daily',
    'analytics_item_daily',
    'analytics_store_hourly',
  ] as const)
    await supabaseAdmin.from(table).delete().in('store_id', stores).throwOnError();
});

afterAll(async () => {
  await deleteTestStores([store.a, store.b], [brandId], [customer, other]);
});

describe('rebuild_store_day', () => {
  it('counts a day from its paid orders, and twice gives identical rows', async () => {
    const day = '2026-03-10';
    await addOrder(ist(day, '12:00'), {
      accepted_at: ist(day, '12:01'),
      ready_at: ist(day, '12:11'),
      sla_breached_at: ist(day, '12:10'),
    });
    await addOrder(ist(day, '13:00'), {
      user_id: other.id,
      status: 'EXPIRED',
      ready_at: ist(day, '13:20'),
    });
    await addOrder(ist(day, '13:30'), { status: 'REJECTED' });
    await rebuild(day);
    const first = await rows(day);
    expect(first.daily).toMatchObject({
      orders_paid: 3,
      orders_collected: 1,
      orders_expired: 1,
      orders_cancelled: 0,
      orders_rejected: 1,
      gross_sales_paise: 6000,
      refunds_paise: 0,
      net_sales_paise: 6000,
      commission_paise: 300,
      avg_accept_seconds: 60,
      avg_prep_minutes: 15,
      p90_prep_minutes: 19,
      sla_breaches: 1,
      unique_customers: 2,
      new_customers: 2,
    });
    expect(first.items).toMatchObject([
      { menu_item_id: item.a, qty_sold: 6, gross_sales_paise: 6000, qty_refunded: 0 },
    ]);
    // Each hour's orders, and those its preparation time measured (the rejected order never got ready).
    expect(first.hours.map((h) => [h.hour, h.orders, h.prep_orders])).toEqual([
      [12, 1, 1],
      [13, 2, 1],
    ]);
    await rebuild(day);
    expect(await rows(day)).toEqual(first);
  });

  it('counts a customer as new only on their first day at the store', async () => {
    await addOrder(ist('2026-03-09'));
    await addOrder(ist('2026-03-10'));
    await rebuild('2026-03-10');
    expect((await rows('2026-03-10')).daily).toMatchObject({
      unique_customers: 1,
      new_customers: 0,
    });
  });

  it("moves yesterday's net when yesterday's order is refunded today", async () => {
    const day = '2026-03-11';
    const orderId = await addOrder(ist(day), { status: 'CANCELLED' });
    await rebuild(day);
    expect((await rows(day)).daily?.net_sales_paise).toBe(2000);
    refund(orderId, 2000);
    await rebuild(day);
    expect((await rows(day)).daily).toMatchObject({
      gross_sales_paise: 2000,
      refunds_paise: 2000,
      net_sales_paise: 0,
      commission_paise: 0,
    });
    expect((await rows(day)).items[0]?.qty_refunded).toBe(2);
  });

  it('puts 03:59 on the day before and 04:00 on the day, by the date the order has if it has one', async () => {
    await addOrder(ist('2026-03-13', '03:59'));
    await addOrder(ist('2026-03-13', '04:00'));
    await addOrder(ist('2026-03-13', '15:00'), { business_date: '2026-03-14' });
    for (const day of ['2026-03-12', '2026-03-13', '2026-03-14']) {
      await rebuild(day);
      expect((await rows(day)).daily?.orders_paid, day).toBe(1);
    }
  });

  it("counts neither another store's orders nor a checkout that was never paid", async () => {
    const day = '2026-03-15';
    await addOrder(ist(day));
    await addOrder(ist(day), {}, 'b');
    await addOrder(ist(day), { status: 'CANCELLED', paid_at: null, payment_status: 'PENDING' });
    await rebuild(day);
    const a = await rows(day);
    expect(a.daily).toMatchObject({ orders_paid: 1, orders_cancelled: 0, gross_sales_paise: 2000 });
    expect(a.items.map((i) => i.menu_item_id)).toEqual([item.a]);
  });
});

describe('what keeps the days current', () => {
  it('rebuilds yesterday for a given now', async () => {
    await addOrder(ist('2026-03-16'));
    // 04:17 the next morning, as the nightly schedule runs.
    await supabaseAdmin
      .rpc('rebuild_yesterday', { p_now: ist('2026-03-17', '04:17') })
      .throwOnError();
    expect((await rows('2026-03-16')).daily?.orders_paid).toBe(1);
  });

  it("marks the event's store-day, the same for a message delivered twice", async () => {
    const day = '2026-03-18';
    const orderId = await addOrder(ist(day));
    for (const [type, aggregateId] of [
      ['order.collected', orderId],
      ['order.collected', orderId],
      ['refund.processed', randomUUID()],
    ] as const) {
      await analyticsHandler.handle(
        {
          msgId: 1,
          attempt: 1,
          enqueuedAt: ist(day),
          event: {
            eventId: randomUUID(),
            type,
            aggregateId,
            storeId: store.a,
            payload: { orderId },
            actor: null,
            requestId: null,
            occurredAt: ist(day),
          },
        },
        { log: logger, signal: new AbortController().signal },
      );
    }
    await sweep();
    expect((await rows(day)).daily?.orders_paid).toBe(1);
  });

  it('rebuilds both days of a moved pre-order', async () => {
    const orderId = await addOrder(ist('2026-03-19'), { business_date: '2026-03-20' });
    await rebuild('2026-03-20');
    await supabaseAdmin
      .from('orders')
      .update({ business_date: '2026-03-21' })
      .eq('id', orderId)
      .throwOnError();
    await sweep();
    expect((await rows('2026-03-20')).daily?.orders_paid).toBe(0);
    expect((await rows('2026-03-21')).daily?.orders_paid).toBe(1);
  });

  it("recounts the customer's next day when an earlier paid order appears or moves", async () => {
    const newCustomers = async (day: string) => (await rows(day)).daily?.new_customers;
    await addOrder(ist('2026-03-25'));
    await rebuild('2026-03-25');
    expect(await newCustomers('2026-03-25')).toBe(1);

    const earlier = await addOrder(ist('2026-03-23'));
    await supabaseAdmin.rpc('mark_analytics_order', { p_order_id: earlier }).throwOnError();
    await sweep();
    expect(await newCustomers('2026-03-25')).toBe(0);

    // Moved past it, the earlier order no longer is: the 25th is the customer's first day again.
    await supabaseAdmin
      .from('orders')
      .update({ business_date: '2026-03-23' })
      .eq('id', earlier)
      .throwOnError();
    await supabaseAdmin
      .from('orders')
      .update({ business_date: '2026-03-27' })
      .eq('id', earlier)
      .throwOnError();
    await sweep();
    expect(await newCustomers('2026-03-25')).toBe(1);
  });

  it('reproduces the rows from empty tables after a backfill mark', async () => {
    const day = '2026-03-22';
    await addOrder(ist(day));
    await rebuild(day);
    const before = await rows(day);
    await supabaseAdmin
      .from('analytics_store_daily')
      .delete()
      .eq('store_id', store.a)
      .throwOnError();
    await supabaseAdmin
      .rpc('mark_analytics_dirty', { p_store_id: store.a, p_from: day, p_to: day })
      .throwOnError();
    await sweep();
    expect(await rows(day)).toEqual(before);
  });

  it('records when an order was accepted', async () => {
    const id = await addOrder(new Date().toISOString(), { status: 'AWAITING_ACCEPTANCE' });
    await supabaseAdmin.rpc('accept_order', { p_order_id: id }).throwOnError();
    const { data } = await supabaseAdmin
      .from('orders')
      .select('accepted_at')
      .eq('id', id)
      .single()
      .throwOnError();
    expect(data.accepted_at).not.toBeNull();
  });
});
