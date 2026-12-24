// Local only: the wait (P6.1). The store's wait follows its queue (and the cache is cleared when it moves), another
// store's orders do not count, the quote prices and estimates a cart without touching stock or writing anything, a
// placed order is promised the quote's `high`, items carry their extra time, and a branch copies the template's.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrderStatus } from '../../src/types/enums';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createBrandOwner,
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  type TestUser,
  moveOrder,
} from '../setup/helpers';
import { paidOrderRequest } from '../setup/payments';

const tag = randomUUID().slice(0, 8);
const slug = (key: string) => `eta-${key}-${tag}`;
const store = { a: '', b: '' };
const item = { a: '', b: '' };
const branches: string[] = [];
let brandId = '';
let manager: TestUser;
let staff: TestUser;
let customer: TestUser;
let owner: TestUser;
const users: TestUser[] = [];

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const cart = (storeId: string, menuItemId: string, quantity = 1, extra: object = {}) => ({
  storeId,
  items: [{ menuItemId, quantity, ...extra }],
});
const wait = async (key: 'a' | 'b') =>
  (await api().get(`/api/stores/${slug(key)}`)).body.store.etaMinutes;
const menuWait = async (key: 'a' | 'b') =>
  (await api().get(`/api/stores/${slug(key)}/menu`)).body.store.etaMinutes;
const quote = (body: object) => api().post('/api/checkout/quote').set(auth(customer)).send(body);
const order = (body: object) =>
  paidOrderRequest()
    .set(auth(customer))
    .send({ customerPhone: '9876543210', ...body });
const place = async (body: object) => {
  const res = await order(body);
  expect(res.status).toBe(201);
  return res.body.order as { id: string; estimatedReadyAt: string; createdAt: string };
};
const move = async (orderId: string, status: OrderStatus) =>
  expect((await moveOrder(api(), store.a, orderId, status).set(auth(staff))).status).toBe(200);
const counts = async () => {
  const [{ count: orders }, { count: events }, { data: row }] = await Promise.all([
    supabaseAdmin
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('store_id', store.a),
    supabaseAdmin
      .from('domain_events')
      .select('id', { count: 'exact', head: true })
      .eq('store_id', store.a),
    supabaseAdmin.from('menu_items').select('stock_quantity').eq('id', item.a).single(),
  ]);
  return { orders, events, stock: row?.stock_quantity };
};

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'ETA', slug: `eta-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  for (const key of ['a', 'b'] as const) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `ETA ${key}`,
        slug: slug(key),
        brand_id: brandId,
        status: 'ACTIVE',
        is_open: true,
        tagline: 'Test',
        description: 'A store for eta.test.ts',
      })
      .select('id')
      .single()
      .throwOnError();
    store[key] = data.id;
    const { data: row } = await supabaseAdmin
      .from('menu_items')
      .insert({
        store_id: store[key],
        name: `Item ${key}`,
        description: 'Test',
        category: 'Test',
        image_url: '/images/x.jpg',
        price_paise: 1000,
        stock_quantity: 50,
      })
      .select('id')
      .single()
      .throwOnError();
    item[key] = row.id;
  }
  manager = await createStoreMember(store.a, 'MANAGER');
  staff = await createStoreMember(store.a, 'STAFF');
  owner = await createBrandOwner(brandId);
  customer = await createTestUser();
  users.push(manager, staff, owner, customer);
}, 60_000);

afterAll(async () => {
  await deleteTestStores([...Object.values(store), ...branches], [brandId], users);
});

describe('the store wait', () => {
  it('starts at the base and the buffer, and rises and falls with the queue (the cache is cleared)', async () => {
    expect(await wait('a')).toEqual({ low: 15, high: 18 });
    // Read once more so the next read would come from the cache if placing did not clear it.
    expect(await menuWait('a')).toEqual({ low: 15, high: 18 });

    const order = await place(cart(store.a, item.a));
    expect(await wait('a')).toEqual({ low: 18, high: 21 });
    expect(await menuWait('a')).toEqual({ low: 18, high: 21 });
    // The older fields carry the same numbers, so a deployed client shows the honest range.
    const { body } = await api().get(`/api/stores/${slug('a')}`);
    expect([body.store.prepTimeMinMinutes, body.store.prepTimeMaxMinutes]).toEqual([18, 21]);

    // Another store's queue is its own.
    expect(await wait('b')).toEqual({ low: 15, high: 18 });

    for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const) await move(order.id, status);
    expect(await wait('a')).toEqual({ low: 15, high: 18 });
  });
});

describe('POST /api/checkout/quote', () => {
  it('prices and estimates the cart, and takes no stock and writes nothing', async () => {
    const before = await counts();
    const res = await quote(cart(store.a, item.a, 3));
    expect(res.status).toBe(200);
    // 15 base + 2 further units at 1 min each, nothing ahead.
    expect(res.body.quote).toMatchObject({ total: 30, etaMinutes: { low: 17, high: 20 } });
    expect(res.body.quote.cancellationPolicy).toHaveProperty('version');
    expect(await counts()).toEqual(before);
  });

  it('promises a placed order the quote’s high for the same queue', async () => {
    const { body } = await quote(cart(store.a, item.a, 2));
    const order = await place(cart(store.a, item.a, 2));
    // The promise starts when the payment lands (confirm_payment), a moment after the checkout made the order.
    const minutes = (Date.parse(order.estimatedReadyAt) - Date.parse(order.createdAt)) / 60_000;
    expect(Math.round(minutes)).toBe(body.quote.etaMinutes.high);
    await move(order.id, 'CANCELLED');
  });

  it('answers what placing the order would: an unknown item, a changed price, a switched-off item', async () => {
    const same = async (body: object, status: number, code: string) => {
      expectError(await quote(body), status, code);
      expectError(await order(body), status, code);
    };
    await same(cart(store.a, item.b), 400, 'ITEM_NOT_FOUND');
    await same(cart(store.a, item.a, 1, { expectedUnitPrice: 99 }), 409, 'PRICE_CHANGED');
    await supabaseAdmin.from('menu_items').update({ is_available: false }).eq('id', item.a);
    try {
      await same(cart(store.a, item.a), 400, 'ITEM_UNAVAILABLE');
    } finally {
      await supabaseAdmin.from('menu_items').update({ is_available: true }).eq('id', item.a);
    }
  });

  it('needs a signed-in caller', async () => {
    expectError(
      await api().post('/api/checkout/quote').send(cart(store.a, item.a)),
      401,
      'UNAUTHORIZED',
    );
  });
});

describe('the settings and an item’s extra time', () => {
  const patch = (body: object) =>
    api().patch(`/api/stores/${store.a}/settings`).set(auth(manager)).send(body);

  it('refuses a maximum below the base, naming the field', async () => {
    const low = await patch({ etaMaxMinutes: 10 });
    expectError(low, 400, 'VALIDATION_ERROR');
    expect(low.body.error.details).toEqual({ field: 'etaMaxMinutes' });
    const high = await patch({ etaBaseMinutes: 100 });
    expectError(high, 400, 'VALIDATION_ERROR');
    expect(high.body.error.details).toEqual({ field: 'etaBaseMinutes' });
    expect((await patch({ etaBaseMinutes: 100, etaMaxMinutes: 120 })).status).toBe(200);
    // The wait shows the new base at once (the settings save clears it).
    expect(await wait('a')).toEqual({ low: 100, high: 103 });
    expect((await patch({ etaBaseMinutes: 15, etaMaxMinutes: 90 })).status).toBe(200);
  });

  it('an item takes longer by its prepOffsetMinutes, held to 0–60, and the public menu does not show it', async () => {
    const edit = (body: object) =>
      api().patch(`/api/stores/${store.a}/menu-items/${item.a}`).set(auth(manager)).send(body);
    for (const bad of [-1, 61, 2.5])
      expectError(await edit({ prepOffsetMinutes: bad }), 400, 'VALIDATION_ERROR');
    const res = await edit({ prepOffsetMinutes: 10 });
    expect(res.status).toBe(200);
    expect(res.body.item.prepOffsetMinutes).toBe(10);
    expect((await quote(cart(store.a, item.a))).body.quote.etaMinutes).toEqual({
      low: 25,
      high: 28,
    });
    const menu = (await api().get(`/api/stores/${slug('a')}/menu`)).body;
    expect(JSON.stringify(menu)).not.toContain('prepOffset');
  });

  it('a branch copies the template’s wait settings and each item’s extra time', async () => {
    await supabaseAdmin
      .from('stores')
      .update({ eta_queue_minutes: 7 })
      .eq('id', store.a)
      .throwOnError();
    await supabaseAdmin
      .from('menu_items')
      .update({ prep_offset_minutes: 10 })
      .eq('id', item.a)
      .throwOnError();
    const { data: branchId } = await supabaseAdmin
      .rpc('create_store_from_template', {
        p_brand_id: brandId,
        p_name: 'ETA branch',
        p_slug: `eta-branch-${tag}`,
      })
      .throwOnError();
    const { data: template } = await supabaseAdmin
      .from('brands')
      .select('template_store_id')
      .eq('id', brandId)
      .single()
      .throwOnError();
    branches.push(branchId, template.template_store_id ?? '');
    const { data: rows } = await supabaseAdmin
      .from('stores')
      .select('eta_queue_minutes')
      .in('id', [branchId, template.template_store_id ?? ''])
      .throwOnError();
    expect(rows.map((row) => row.eta_queue_minutes)).toEqual([7, 7]);
    const { data: copied } = await supabaseAdmin
      .from('menu_items')
      .select('prep_offset_minutes')
      .eq('store_id', branchId)
      .throwOnError();
    expect(copied.map((row) => row.prep_offset_minutes)).toEqual([10]);
  });
});
