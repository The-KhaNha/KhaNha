// Local only: pickup (P6.2). A placed order gets a random three-digit token for its store's business day; where the
// store checks codes (pickup_qr, on here for store a only) its owner sees the 6-digit code once it is ready, staff never do; a code (typed or scanned) opens only this store's collectable orders,
// every miss answers alike; collecting with a code counts wrong ones and locks after five, leaving the manual way;
// and the counter screen shows READY tokens only, cleared by the API's moves.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrderStatus } from '../../src/types/enums';
import type { Json } from '../../src/types/database';
import { invalidate } from '../../src/utils/cache';
import { pickupCode } from '../../src/utils/pickupCode';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  localExec,
  localSql,
  testStoreIsolation,
  type TestUser,
  moveOrder,
} from '../setup/helpers';
import { paidOrderRequest } from '../setup/payments';

const tag = randomUUID().slice(0, 8);
const slug = (key: string) => `pickup-${key}-${tag}`;
const store = { a: '', b: '', draft: '' };
const item = { a: '', b: '' };
let brandId = '';
let staffA: TestUser;
let staffB: TestUser;
let customer: TestUser;
let other: TestUser;
const users: TestUser[] = [];
// The seeded pickup_qr row as it was, put back after: it is shared with every other suite.
let pickupFlag: { enabled: boolean; rules: NonNullable<Json> } | null = null;

type Order = {
  id: string;
  status: OrderStatus;
  pickup: { token: string; code: string | null; qrPayload: string | null } | null;
};

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const place = async (key: 'a' | 'b') => {
  const res = await paidOrderRequest()
    .set(auth(customer))
    .send({
      customerPhone: '9876543210',
      storeId: store[key],
      items: [{ menuItemId: item[key], quantity: 1 }],
    });
  expect(res.status).toBe(201);
  return res.body.order as Order;
};
const move = async (orderId: string, status: OrderStatus, key: 'a' | 'b' = 'a') => {
  const res = await moveOrder(api(), store[key], orderId, status).set(
    auth(key === 'a' ? staffA : staffB),
  );
  expect(res.status).toBe(200);
  return res.body.order as Order;
};
const toReady = async (orderId: string, key: 'a' | 'b' = 'a') => {
  await move(orderId, 'PREPARING', key);
  return move(orderId, 'READY', key);
};
const own = async (orderId: string) =>
  (await api().get(`/api/orders/${orderId}`).set(auth(customer))).body.order as Order;
const verify = (code: string, key: 'a' | 'b' = 'a', user = staffA) =>
  api().post(`/api/stores/${store[key]}/orders/verify-pickup`).set(auth(user)).send({ code });
const collect = (orderId: string, body: object, key: 'a' | 'b' = 'a') =>
  api()
    .post(`/api/stores/${store[key]}/orders/${orderId}/collect`)
    .set(auth(key === 'a' ? staffA : staffB))
    .send(body);
const display = (ref: string) => api().get(`/api/stores/${ref}/display`);
const codeOf = (orderId: string) => {
  const code = pickupCode(orderId);
  if (!code) throw new Error('PICKUP_CODE_SECRET is not set for the tests');
  return code;
};
const wrong = (code: string) => String((Number(code) + 1) % 10 ** 6).padStart(6, '0');

/** An order at `key`'s store, written directly, for an EXPIRED order without the sweep, and fixed ids. */
async function insertOrder(
  storeId: string,
  status: OrderStatus,
  extra: {
    id?: string;
    updated_at?: string;
    pickup_token?: string;
    business_date?: string;
    pickup_deadline?: string;
  } = {},
) {
  const { data } = await supabaseAdmin
    .from('orders')
    .insert({
      user_id: customer.id,
      store_id: storeId,
      store_name: 'Pickup test',
      customer_name: 'Test',
      total_paise: 1000,
      estimated_ready_at: new Date().toISOString(),
      status,
      ...extra,
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Pickup', slug: `pickup-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  for (const key of ['a', 'b', 'draft'] as const) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `Pickup ${key}`,
        slug: slug(key),
        brand_id: brandId,
        status: key === 'draft' ? 'DRAFT' : 'ACTIVE',
        is_open: true,
        tagline: 'Test',
        description: 'A store for pickup.test.ts',
        token_prefix: key === 'b' ? 'B' : 'A',
      })
      .select('id')
      .single()
      .throwOnError();
    store[key] = data.id;
    if (key === 'draft') continue;
    const { data: row } = await supabaseAdmin
      .from('menu_items')
      .insert({
        store_id: store[key],
        name: `Item ${key}`,
        description: 'Test',
        category: 'Test',
        image_url: '/images/x.jpg',
        price_paise: 1000,
        stock_quantity: 500,
      })
      .select('id')
      .single()
      .throwOnError();
    item[key] = row.id;
  }
  staffA = await createStoreMember(store.a, 'STAFF');
  staffB = await createStoreMember(store.b, 'STAFF');
  customer = await createTestUser();
  other = await createTestUser();
  users.push(staffA, staffB, customer, other);
  const { data: flag } = await supabaseAdmin
    .from('feature_flags')
    .select('enabled, rules')
    .eq('key', 'pickup_qr')
    .single()
    .throwOnError();
  pickupFlag = flag;
  await supabaseAdmin
    .from('feature_flags')
    .update({ enabled: true, rules: { storeIds: [store.a] } })
    .eq('key', 'pickup_qr')
    .throwOnError();
  invalidate('feature_flags');
}, 60_000);

afterAll(async () => {
  if (pickupFlag) {
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled: pickupFlag.enabled, rules: pickupFlag.rules })
      .eq('key', 'pickup_qr')
      .throwOnError();
    invalidate('feature_flags');
  }
  await deleteTestStores(Object.values(store), [brandId], users);
});

describe('tokens', () => {
  it('gives each placed order a random three-digit token, distinct at its store that day', async () => {
    const first = await place('a');
    const second = await place('a');
    const atB = await place('b');
    expect(first.pickup).toEqual({
      token: expect.stringMatching(/^\d{3}$/),
      code: null,
      qrPayload: null,
    });
    expect(second.pickup?.token).toMatch(/^\d{3}$/);
    expect(second.pickup?.token).not.toBe(first.pickup?.token);
    expect(atB.pickup?.token).toMatch(/^\d{3}$/);
    const [row] = localSql<{ business_date: string; expected: string }>(
      `select business_date::text, public.business_date(created_at, 'Asia/Kolkata')::text as expected
         from public.orders where id = '${first.id}'`,
    );
    expect(row?.business_date).toBe(row?.expected);
  });

  // Through place_order: a random draw is distinct only against orders already written, which the counter's lock
  // guarantees by holding each placement until its order row exists.
  it('gives thirty placements at once thirty distinct tokens', async () => {
    const orders = await Promise.all(Array.from({ length: 30 }, () => place('b')));
    const tokens = orders.map((o) => o.pickup?.token);
    expect(new Set(tokens).size).toBe(30);
    for (const token of tokens) expect(token).toMatch(/^\d{3}$/);
  });

  it('rolls the business day over at 04:00 store-local and moves to four digits after 900 orders', () => {
    const [days] = localSql<{ before: string; after: string }>(
      `select public.business_date('2026-12-02 22:29:00+00', 'Asia/Kolkata')::text as before,
              public.business_date('2026-12-02 22:31:00+00', 'Asia/Kolkata')::text as after`,
    );
    // 03:59 and 04:01 IST on 3 December.
    expect(days).toEqual({ before: '2026-12-02', after: '2026-12-03' });
    localExec(
      `insert into public.store_token_counters (store_id, business_date, last_value)
       values ('${store.b}', '2001-01-02', 899), ('${store.b}', '2001-01-03', 900)`,
    );
    const [last3, first4] = localSql<{ token: string }>(
      `select public.next_pickup_token('${store.b}', '2001-01-02') as token
       union all select public.next_pickup_token('${store.b}', '2001-01-03')`,
    );
    expect(last3?.token).toMatch(/^\d{3}$/);
    expect(first4?.token).toMatch(/^\d{4}$/);
  });
});

describe('the code', () => {
  it('is never given where the store does not check codes: the customer says the token', async () => {
    const order = await place('b');
    await move(order.id, 'PREPARING', 'b');
    await move(order.id, 'READY', 'b');
    const res = await api().get(`/api/orders/${order.id}`).set(auth(customer));
    expect(res.body.order.pickup).toEqual({
      token: order.pickup?.token,
      code: null,
      qrPayload: null,
    });
    const list = await api().get('/api/orders').set(auth(customer));
    const listed = (list.body.orders as Order[]).find((o) => o.id === order.id);
    expect(listed?.pickup).toEqual({ token: order.pickup?.token, code: null, qrPayload: null });
  });

  it("is the owner's once the order is ready, never staff's, and only in the owner's payloads", async () => {
    const order = await place('a');
    expect((await own(order.id)).pickup?.code).toBeNull();
    const ready = await toReady(order.id);
    // The staff answer to the move itself carries no code.
    expect(ready.pickup).toEqual({ token: order.pickup?.token, code: null, qrPayload: null });
    const code = codeOf(order.id);
    expect((await own(order.id)).pickup).toEqual({
      token: order.pickup?.token,
      code,
      qrPayload: `fp1:${order.id}:${code}`,
    });
    const list = await api().get('/api/orders').set(auth(customer));
    expect(JSON.stringify(list.body)).toContain(code);

    const board = await api().get(`/api/stores/${store.a}/orders`).set(auth(staffA));
    const asStaff = await api().get(`/api/orders/${order.id}`).set(auth(staffA));
    for (const res of [board, asStaff]) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(`fp1:${order.id}`);
    }
    expect(asStaff.body.order.pickup.code).toBeNull();
    // Another customer cannot see the order at all.
    expectError(await api().get(`/api/orders/${order.id}`).set(auth(other)), 404, 'NOT_FOUND');
  });
});

describe('verify-pickup', () => {
  it('opens the ready order by its typed code or its QR, and never shows the code to staff', async () => {
    const order = await place('a');
    await toReady(order.id);
    const code = codeOf(order.id);
    for (const typed of [code, `fp1:${order.id}:${code}`]) {
      const res = await verify(typed);
      expect(res.status).toBe(200);
      expect((res.body.orders as Order[]).map((o) => o.id)).toContain(order.id);
      expect(JSON.stringify(res.body)).not.toContain(`fp1:${order.id}`);
    }
  });

  it("answers a wrong code, another store's code, a collected order's code and a QR's wrong code alike", async () => {
    const atB = await place('b');
    await toReady(atB.id, 'b');
    const collected = await place('a');
    await toReady(collected.id);
    const collectedCode = codeOf(collected.id);
    await move(collected.id, 'COLLECTED');
    const preparing = await place('a');
    await move(preparing.id, 'PREPARING');

    const misses = [
      codeOf(atB.id),
      `fp1:${atB.id}:${codeOf(atB.id)}`,
      collectedCode,
      codeOf(preparing.id),
      `fp1:${collected.id}:${wrong(collectedCode)}`,
    ];
    const bodies = new Set<string>();
    for (const typed of misses) {
      const res = await verify(typed);
      // A code another order at this store happens to share would match it; the miss is about the order asked for.
      // Only a typed six-digit code may collide; a QR names its order, so a miss there is always a 400.
      if (res.status === 200 && !typed.startsWith('fp1:')) {
        const ids = (res.body.orders as Order[]).map((o) => o.id);
        for (const id of [atB.id, collected.id, preparing.id]) expect(ids).not.toContain(id);
        continue;
      }
      expectError(res, 400, 'PICKUP_CODE_INVALID');
      bodies.add(JSON.stringify(res.body));
    }
    expect(bodies.size).toBe(1);
  });

  it('offers every ready order that shares a code, so staff choose by token', async () => {
    // Two order ids whose six digits collide: a birthday search over random ids, a few thousand HMACs.
    const seen = new Map<string, string>();
    let pair: [string, string] | undefined;
    while (!pair) {
      const id = randomUUID();
      const code = codeOf(id);
      const earlier = seen.get(code);
      if (earlier) pair = [earlier, id];
      else seen.set(code, id);
    }
    await insertOrder(store.a, 'READY', { id: pair[0], pickup_token: 'Z-001' });
    await insertOrder(store.a, 'READY', { id: pair[1], pickup_token: 'Z-002' });
    const res = await verify(codeOf(pair[0]));
    expect(res.status).toBe(200);
    expect((res.body.orders as Order[]).map((o) => o.pickup?.token).sort()).toEqual([
      'Z-001',
      'Z-002',
    ]);
  });

  it('finds an order that expired within the last day, whatever its business date, and not an older one', async () => {
    const recent = await insertOrder(store.a, 'EXPIRED', {
      updated_at: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    });
    const old = await insertOrder(store.a, 'EXPIRED', {
      updated_at: new Date(Date.now() - 30 * 3600 * 1000).toISOString(),
    });
    expect((await verify(codeOf(recent))).status).toBe(200);
    const res = await verify(codeOf(old));
    if (res.status === 200)
      expect((res.body.orders as Order[]).map((o) => o.id)).not.toContain(old);
    else expectError(res, 400, 'PICKUP_CODE_INVALID');
  });

  it('counts the day from the pickup deadline: a wrong code, which moves updated_at, keeps no expired order open', async () => {
    const stale = await insertOrder(store.a, 'EXPIRED', {
      updated_at: new Date().toISOString(),
      pickup_deadline: new Date(Date.now() - 30 * 3600 * 1000).toISOString(),
    });
    const res = await verify(codeOf(stale));
    if (res.status === 200)
      expect((res.body.orders as Order[]).map((o) => o.id)).not.toContain(stale);
    else expectError(res, 400, 'PICKUP_CODE_INVALID');
  });

  it('finds a ready order however many old expired orders the store has', async () => {
    const old = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    await supabaseAdmin
      .from('orders')
      .insert(
        Array.from({ length: 520 }, () => ({
          user_id: customer.id,
          store_id: store.b,
          store_name: 'Pickup test',
          customer_name: 'Test',
          total_paise: 1000,
          estimated_ready_at: old,
          status: 'EXPIRED' as const,
          updated_at: old,
        })),
      )
      .throwOnError();
    const order = await place('b');
    await toReady(order.id, 'b');
    const res = await verify(codeOf(order.id), 'b', staffB);
    expect(res.status).toBe(200);
    expect((res.body.orders as Order[]).map((o) => o.id)).toContain(order.id);
  });

  it("counts a scanned QR's wrong code against its order, locks it after five, and then no code opens it", async () => {
    const order = await place('a');
    await toReady(order.id);
    const code = codeOf(order.id);
    const qr = (c: string) => `fp1:${order.id}:${c}`;
    for (let i = 0; i < 5; i += 1)
      expectError(await verify(qr(wrong(code))), 400, 'PICKUP_CODE_INVALID');
    const { data } = await supabaseAdmin
      .from('orders')
      .select('status, pickup_failed_attempts')
      .eq('id', order.id)
      .single()
      .throwOnError();
    // Counted, never collected.
    expect(data).toEqual({ status: 'READY', pickup_failed_attempts: 5 });
    expectError(await verify(qr(code)), 423, 'PICKUP_LOCKED');
    // A typed code names no order: the locked one simply never matches.
    const typed = await verify(code);
    if (typed.status === 200)
      expect((typed.body.orders as Order[]).map((o) => o.id)).not.toContain(order.id);
    else expectError(typed, 400, 'PICKUP_CODE_INVALID');
    // The way out is the manual hand-over.
    expect((await collect(order.id, { method: 'MANUAL' })).status).toBe(200);
  });

  it('refuses a malformed code before any lookup', async () => {
    for (const code of ['12345', '1234567', 'abcdef', 'fp1:x:123456'])
      expectError(await verify(code), 400, 'VALIDATION_ERROR');
  });
});

describe('collect', () => {
  it('checks the code against the stored id when the route names the order in upper case', async () => {
    const id = await insertOrder(store.a, 'READY');
    const res = await collect(id.toUpperCase(), { method: 'CODE', code: codeOf(id) });
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('COLLECTED');
  });

  it('collects with the right code, records how, and a repeat is 200 with nothing more', async () => {
    const order = await place('a');
    await toReady(order.id);
    const res = await collect(order.id, { method: 'CODE', code: codeOf(order.id) });
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('COLLECTED');
    const events = async () =>
      (
        await supabaseAdmin
          .from('domain_events')
          .select('id', { count: 'exact', head: true })
          .eq('aggregate_id', order.id)
          .eq('type', 'order.collected')
      ).count;
    expect(await events()).toBe(1);
    const again = await collect(order.id, { method: 'QR', code: wrong(codeOf(order.id)) });
    expect(again.status).toBe(200);
    expect(await events()).toBe(1);
    const { data } = await supabaseAdmin
      .from('orders')
      .select('pickup_method, pickup_verified_at')
      .eq('id', order.id)
      .single()
      .throwOnError();
    expect(data.pickup_method).toBe('CODE');
    expect(data.pickup_verified_at).not.toBeNull();
  });

  it('counts wrong codes, locks after five, and still lets a manual hand-over through', async () => {
    const order = await place('a');
    await toReady(order.id);
    const bad = wrong(codeOf(order.id));
    for (let i = 0; i < 5; i += 1)
      expectError(
        await collect(order.id, { method: 'CODE', code: bad }),
        400,
        'PICKUP_CODE_INVALID',
      );
    // Locked: even the right code is refused now.
    expectError(
      await collect(order.id, { method: 'QR', code: codeOf(order.id) }),
      423,
      'PICKUP_LOCKED',
    );
    const manual = await collect(order.id, { method: 'MANUAL' });
    expect(manual.status).toBe(200);
    expect(manual.body.order.status).toBe('COLLECTED');
    const { data } = await supabaseAdmin
      .from('orders')
      .select('pickup_method, pickup_failed_attempts')
      .eq('id', order.id)
      .single()
      .throwOnError();
    expect(data).toEqual({ pickup_method: 'MANUAL', pickup_failed_attempts: 5 });
  });

  it("records the status route's collection as MANUAL, and judges no code before the order is ready", async () => {
    const order = await place('a');
    await move(order.id, 'PREPARING');
    expectError(
      await collect(order.id, { method: 'CODE', code: wrong(codeOf(order.id)) }),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    await move(order.id, 'READY');
    await move(order.id, 'COLLECTED');
    const { data } = await supabaseAdmin
      .from('orders')
      .select('pickup_method, pickup_failed_attempts')
      .eq('id', order.id)
      .single()
      .throwOnError();
    expect(data).toEqual({ pickup_method: 'MANUAL', pickup_failed_attempts: 0 });
  });

  it("refuses another store's order through this store's route as missing", async () => {
    const atB = await place('b');
    await toReady(atB.id, 'b');
    expectError(await collect(atB.id, { method: 'CODE', code: codeOf(atB.id) }), 404, 'NOT_FOUND');
  });

  it('refuses a body without a method or a code', async () => {
    const id = randomUUID();
    for (const body of [{}, { method: 'CODE' }, { method: 'CODE', code: '12' }, { method: 'X' }])
      expectError(await collect(id, body), 400, 'VALIDATION_ERROR');
  });
});

describe('the counter screen', () => {
  it('shows READY tokens only, adds and drops them as orders move (the cache is cleared)', async () => {
    const order = await place('a');
    const before = await display(slug('a'));
    expect(before.status).toBe(200);
    expect(before.body.display.storeName).toBe('Pickup a');
    expect(before.body.display.ready).not.toContain(order.pickup?.token);
    await toReady(order.id);
    expect((await display(slug('a'))).body.display.ready).toContain(order.pickup?.token);
    await collect(order.id, { method: 'MANUAL' });
    expect((await display(store.a)).body.display.ready).not.toContain(order.pickup?.token);
  });

  it('keeps placement order when a wrong code touches an order', async () => {
    const first = await place('b');
    const second = await place('b');
    await toReady(first.id, 'b');
    await toReady(second.id, 'b');
    // A wrong code updates the first order's row (its failure count), which bumps updated_at.
    const res = await collect(first.id, { method: 'CODE', code: wrong(codeOf(first.id)) }, 'b');
    expectError(res, 400, 'PICKUP_CODE_INVALID');
    const ready = (await display(slug('b'))).body.display.ready as string[];
    expect(ready.indexOf(first.pickup?.token ?? '')).toBeLessThan(
      ready.indexOf(second.pickup?.token ?? ''),
    );
  });

  it("shows only today's tokens: yesterday's uncollected A-777 never tells today's A-777 to come", async () => {
    await insertOrder(store.a, 'READY', { pickup_token: 'A-777', business_date: '2001-01-01' });
    // An API move clears the cached screen, so the next read sees the database.
    const order = await place('a');
    await toReady(order.id);
    const ready = (await display(slug('a'))).body.display.ready as string[];
    expect(ready).toContain(order.pickup?.token);
    expect(ready).not.toContain('A-777');
  });

  it('carries nothing but the store name and tokens', async () => {
    const order = await place('a');
    await toReady(order.id);
    const res = await display(slug('a'));
    expect(Object.keys(res.body.display).sort()).toEqual(['ready', 'storeName']);
    expect(JSON.stringify(res.body)).not.toContain(order.id);
    for (const token of res.body.display.ready as string[]) expect(token).toMatch(/^\d{3,5}$/);
  });

  it('is 404 for a store not trading or unknown', async () => {
    expectError(await display(slug('draft')), 404, 'NOT_FOUND');
    expectError(await display(randomUUID()), 404, 'NOT_FOUND');
  });
});

// verify-pickup addresses no order: another store's code through this store is the uniform 400 (above), so the
// isolation cases are written out here instead of testStoreIsolation's 404 one.
describe('verify-pickup — who may check', () => {
  it("is 401 signed out, 403 for a customer and for another store's staff", async () => {
    expect(
      (await api().post(`/api/stores/${store.a}/orders/verify-pickup`).send({ code: '000000' }))
        .status,
    ).toBe(401);
    for (const user of [customer, staffB])
      expectError(await verify('000000', 'a', user), 403, 'FORBIDDEN');
  });
});

testStoreIsolation(
  'POST /api/stores/:storeId/orders/:orderId/collect',
  (http, storeId, orderId) =>
    http.post(`/api/stores/${storeId}/orders/${orderId}/collect`).send({ method: 'MANUAL' }),
  (storeId) => insertOrder(storeId, 'READY'),
);
