// Local only: the edges of the wait (P6.1). A quote for a store that is not trading is 404, a new item can carry its
// extra time, and confirm_payment promises only an estimate inside 1-600 minutes (anything else keeps the store's fixed max).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createBrandOwner,
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  type TestUser,
} from '../setup/helpers';
import { checkoutArgs, payAtRpc } from '../setup/payments';

const tag = randomUUID().slice(0, 8);
let brandId = '';
let storeId = '';
let itemId = '';
let manager: TestUser;
let customer: TestUser;
const users: TestUser[] = [];
const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'ETA edges', slug: `eta-edges-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  const { data: store } = await supabaseAdmin
    .from('stores')
    .insert({
      name: 'ETA edges',
      slug: `eta-edges-${tag}`,
      brand_id: brandId,
      status: 'ACTIVE',
      is_open: true,
      tagline: 'Test',
      description: 'A store for eta-edges.test.ts',
    })
    .select('id')
    .single()
    .throwOnError();
  storeId = store.id;
  const { data: row } = await supabaseAdmin
    .from('menu_items')
    .insert({
      store_id: storeId,
      name: 'Edge item',
      description: 'Test',
      category: 'Test',
      image_url: '/images/x.jpg',
      price_paise: 1000,
      stock_quantity: 50,
    })
    .select('id')
    .single()
    .throwOnError();
  itemId = row.id;
  manager = await createStoreMember(storeId, 'MANAGER');
  customer = await createTestUser();
  users.push(manager, customer, await createBrandOwner(brandId));
}, 60_000);

afterAll(async () => {
  await deleteTestStores([storeId], [brandId], users);
});

describe('the quote for a store that is not trading', () => {
  it.each(['SUSPENDED', 'DRAFT', 'ARCHIVED'] as const)('%s is 404 NOT_FOUND', async (status) => {
    await supabaseAdmin.from('stores').update({ status }).eq('id', storeId).throwOnError();
    try {
      const res = await api()
        .post('/api/checkout/quote')
        .set(auth(customer))
        .send({ storeId, items: [{ menuItemId: itemId, quantity: 1 }] });
      expectError(res, 404, 'NOT_FOUND');
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ status: 'ACTIVE' })
        .eq('id', storeId)
        .throwOnError();
    }
  });
});

describe('creating an item with its extra time', () => {
  const create = (extra: object) =>
    api()
      .post(`/api/stores/${storeId}/menu-items`)
      .set(auth(manager))
      .send({ name: `New ${randomUUID().slice(0, 6)}`, price: 50, category: 'Test', ...extra });

  it('keeps prepOffsetMinutes (default 0) and holds it to 0-60', async () => {
    const withOffset = await create({ prepOffsetMinutes: 60 });
    expect(withOffset.status).toBe(201);
    expect(withOffset.body.item.prepOffsetMinutes).toBe(60);
    const without = await create({});
    expect(without.status).toBe(201);
    expect(without.body.item.prepOffsetMinutes).toBe(0);
    for (const bad of [-1, 61, 1.5, '5'])
      expectError(await create({ prepOffsetMinutes: bad }), 400, 'VALIDATION_ERROR');
  });
});

describe('confirm_payment p_promised_minutes', () => {
  const placeWith = async (promised: number | null) => {
    const { data: orderId } = await supabaseAdmin
      .rpc('create_checkout', {
        ...(await checkoutArgs(storeId)),
        p_user_id: customer.id,
        p_store_id: storeId,
        p_customer_name: 'Edge',
        p_lines: [
          {
            menu_item_id: itemId,
            name: 'Edge item',
            quantity: 1,
            unit_price_paise: 1000,
            modifier_option_ids: [],
          },
        ],
      })
      .throwOnError();
    await payAtRpc(orderId, promised === null ? {} : { promisedMinutes: promised });
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('created_at, estimated_ready_at')
      .eq('id', orderId)
      .single()
      .throwOnError();
    return Math.round(
      (Date.parse(order.estimated_ready_at) - Date.parse(order.created_at)) / 60_000,
    );
  };

  it.each([
    [1, 1],
    [600, 600],
    [45, 45],
    [0, 15],
    [601, 15],
    [-5, 15],
    [null, 15],
  ])('%s minutes promised gives %s', async (promised, expected) => {
    expect(await placeWith(promised)).toBe(expected);
  });
});
