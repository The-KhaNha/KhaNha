// Local only: "Your usuals" (P7.6): user_top_items' score and filters, and GET /api/me/stores/:storeId/usuals.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { USUALS_MAX } from '../../src/services/usuals.service';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { useFlag } from '../setup/flags';
import {
  createTestUser,
  deleteOrders,
  deleteTestStores,
  resetSiteSettings,
  type TestUser,
  expectError,
} from '../setup/helpers';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const HALF_LIFE = 30;
const tag = randomUUID().slice(0, 8);
const store = { a: '', b: '' };
let brandId = '';
let customer: TestUser;
let other: TestUser;

useFlag('usuals', true);

async function addItem(storeId: string, extra: { is_available?: boolean } = {}) {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .insert({
      store_id: storeId,
      name: `Item ${randomUUID().slice(0, 8)}`,
      description: 'Test',
      category: 'Test',
      image_url: '/images/x.jpg',
      price_paise: 1000,
      ...extra,
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

/** One order of `user` holding `itemIds`, `ageDays` old. */
async function addOrder(
  user: TestUser,
  storeId: string,
  itemIds: string[],
  ageDays = 0,
  status: 'COLLECTED' | 'CANCELLED' = 'COLLECTED',
) {
  const at = new Date(NOW - ageDays * DAY).toISOString();
  const { data: order } = await supabaseAdmin
    .from('orders')
    .insert({
      user_id: user.id,
      store_id: storeId,
      store_name: 'Usuals',
      customer_name: 'Test',
      total_paise: 1000,
      estimated_ready_at: at,
      created_at: at,
      status,
    })
    .select('id')
    .single()
    .throwOnError();
  await supabaseAdmin
    .from('order_items')
    .insert(
      itemIds.map((menu_item_id, at) => ({
        order_id: order.id,
        line_number: at + 1,
        menu_item_id,
        name: 'Item',
        category: 'Test',
        quantity: 1,
        reserved_quantity: 0,
        unit_price_paise: 1000,
        base_unit_price_paise: 1000,
        line_total_paise: 1000,
      })),
    )
    .throwOnError();
}

async function orderTimes(
  times: number,
  user: TestUser,
  storeId: string,
  itemId: string,
  ageDays = 0,
) {
  for (let i = 0; i < times; i += 1) await addOrder(user, storeId, [itemId], ageDays);
}

const top = async (user: TestUser, storeId: string, now = NOW) => {
  const { data } = await supabaseAdmin
    .rpc('user_top_items', {
      p_user_id: user.id,
      p_store_id: storeId,
      p_limit: USUALS_MAX,
      p_now: new Date(now).toISOString(),
    })
    .throwOnError();
  return data;
};
const get = (user: TestUser, storeId: string) =>
  api()
    .get(`/api/me/stores/${storeId}/usuals`)
    .set({ Authorization: `Bearer ${user.token}` });

beforeAll(async () => {
  await resetSiteSettings();
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Usuals', slug: `usuals-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  for (const key of ['a', 'b'] as const) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `Usuals ${key}`,
        slug: `usuals-${key}-${tag}`,
        brand_id: brandId,
        status: 'ACTIVE',
        is_open: true,
        tagline: 'Test',
        description: 'A store for usuals.test.ts',
      })
      .select('id')
      .single()
      .throwOnError();
    store[key] = data.id;
  }
  [customer, other] = await Promise.all([createTestUser(), createTestUser()]);
});

afterAll(async () => {
  const stores = [store.a, store.b];
  await deleteOrders('store_id', stores);
  await deleteTestStores(stores, [brandId], [customer, other]);
  invalidate();
});

describe('user_top_items', () => {
  it('lets recency beat frequency exactly where the half-life says', async () => {
    const [recent, five, six] = await Promise.all([
      addItem(store.a),
      addItem(store.a),
      addItem(store.a),
    ]);
    // Weights exp(-age / half-life): 2 today = 2; 5 at one half-life = 5/e = 1.84; 6 = 6/e = 2.21.
    await orderTimes(2, customer, store.a, recent);
    await orderTimes(5, customer, store.a, five, HALF_LIFE);
    await orderTimes(6, customer, store.a, six, HALF_LIFE);
    expect((await top(customer, store.a)).map((r) => [r.menu_item_id, r.order_count])).toEqual([
      [six, 6],
      [recent, 2],
      [five, 5],
    ]);
    await deleteOrders('store_id', [store.a]);
  });

  it('needs separate orders: one order is not a usual, however many lines it has', async () => {
    const item = await addItem(store.a);
    await addOrder(customer, store.a, [item, item]);
    await addOrder(customer, store.a, [item], 1, 'CANCELLED');
    expect(await top(customer, store.a)).toEqual([]);
    await deleteOrders('store_id', [store.a]);
  });

  it('keeps each account and each store to itself, and leaves out what cannot be bought', async () => {
    const [mine, off] = await Promise.all([
      addItem(store.a),
      addItem(store.a, { is_available: false }),
    ]);
    const elsewhere = await addItem(store.b);
    await orderTimes(2, customer, store.a, mine);
    await orderTimes(2, customer, store.a, off);
    await orderTimes(2, customer, store.b, elsewhere);
    expect((await top(customer, store.a)).map((r) => r.menu_item_id)).toEqual([mine]);
    expect(await top(other, store.a)).toEqual([]);
    await deleteOrders('store_id', [store.a, store.b]);
  });

  it('gives none at a store taken back to DRAFT, and all again once it is live', async () => {
    const item = await addItem(store.a);
    await orderTimes(2, customer, store.a, item);
    const setStatus = (status: 'DRAFT' | 'ACTIVE') =>
      supabaseAdmin.from('stores').update({ status }).eq('id', store.a).throwOnError();
    await setStatus('DRAFT');
    try {
      expect(await top(customer, store.a)).toEqual([]);
    } finally {
      await setStatus('ACTIVE');
    }
    expect(await top(customer, store.a)).toHaveLength(1);
    await deleteOrders('store_id', [store.a]);
  });

  it('forgets orders older than 90 days at p_now', async () => {
    const item = await addItem(store.a);
    await orderTimes(2, customer, store.a, item);
    expect(await top(customer, store.a, NOW + 89 * DAY)).toHaveLength(1);
    expect(await top(customer, store.a, NOW + 91 * DAY)).toEqual([]);
    await deleteOrders('store_id', [store.a]);
  });
});

describe('GET /api/me/stores/:storeId/usuals', () => {
  it('serves the caller’s own, privately; a second account gets none of them', async () => {
    const item = await addItem(store.a);
    await orderTimes(2, customer, store.a, item);
    const res = await get(customer, store.a);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({ userId: customer.id, items: [{ menuItemId: item, orderCount: 2 }] });
    expect((await get(other, store.a)).body).toEqual({ userId: other.id, items: [] });
  });

  it('needs a signed-in caller and a store id', async () => {
    expectError(await api().get(`/api/me/stores/${store.a}/usuals`), 401, 'UNAUTHORIZED');
    expectError(await get(customer, 'nope'), 400, 'VALIDATION_ERROR');
  });

  it('is empty while the flag is off', async () => {
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled: false })
      .eq('key', 'usuals')
      .throwOnError();
    invalidate('feature_flags');
    const res = await get(customer, store.a);
    expect([res.status, res.body]).toEqual([200, { userId: customer.id, items: [] }]);
  });
});
