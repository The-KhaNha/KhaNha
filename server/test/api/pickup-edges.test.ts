// Local only: pickup edge cases beyond pickup.test.ts (P6.2): the verify/collect request bounds, who may collect, the
// code absent from every staff-facing body, a cancelled order's collect, and the per-day token index.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrderStatus } from '../../src/types/enums';
import { pickupCode } from '../../src/utils/pickupCode';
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
const ids = { storeA: '', storeX: '', brandA: '', brandX: '', itemA: '' };
let staff: TestUser;
let manager: TestUser;
let owner: TestUser;
let foreignStaff: TestUser;
let customer: TestUser;
const users: TestUser[] = [];

type Order = {
  id: string;
  pickup: { token: string; code: string | null; qrPayload: string | null };
};
const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const base = () => `/api/stores/${ids.storeA}/orders`;
const codeOf = (id: string) => {
  const code = pickupCode(id);
  if (!code) throw new Error('PICKUP_CODE_SECRET is not set for the tests');
  return code;
};
const place = async () => {
  const res = await paidOrderRequest()
    .set(auth(customer))
    .send({
      customerPhone: '9876543210',
      storeId: ids.storeA,
      items: [{ menuItemId: ids.itemA, quantity: 1 }],
    });
  expect(res.status).toBe(201);
  return res.body.order as Order;
};
const move = (id: string, status: OrderStatus, user = staff) =>
  moveOrder(api(), ids.storeA, id, status).set(auth(user));
const ready = async () => {
  const order = await place();
  for (const s of ['PREPARING', 'READY'] as const)
    expect((await move(order.id, s)).status).toBe(200);
  return order;
};
const verify = (body: object) => api().post(`${base()}/verify-pickup`).set(auth(staff)).send(body);
const collect = (id: string, body: object, user = staff, storeId = ids.storeA) =>
  api().post(`/api/stores/${storeId}/orders/${id}/collect`).set(auth(user)).send(body);
const attempts = async (id: string) =>
  (
    await supabaseAdmin
      .from('orders')
      .select('pickup_failed_attempts')
      .eq('id', id)
      .single()
      .throwOnError()
  ).data.pickup_failed_attempts;

async function makeStore(brand: string, name: string) {
  const { data } = await supabaseAdmin
    .from('stores')
    .insert({
      name,
      slug: `${name}-${tag}`,
      brand_id: brand,
      status: 'ACTIVE',
      is_open: true,
      tagline: 'Test',
      description: 'pickup-edges.test.ts',
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

beforeAll(async () => {
  for (const key of ['brandA', 'brandX'] as const) {
    const { data } = await supabaseAdmin
      .from('brands')
      .insert({ name: key, slug: `pe-${key.toLowerCase()}-${tag}`, status: 'ACTIVE' })
      .select('id')
      .single()
      .throwOnError();
    ids[key] = data.id;
  }
  ids.storeA = await makeStore(ids.brandA, 'pe-a');
  ids.storeX = await makeStore(ids.brandX, 'pe-x');
  const { data } = await supabaseAdmin
    .from('menu_items')
    .insert({
      store_id: ids.storeA,
      name: 'Item',
      description: 'Test',
      category: 'Test',
      image_url: '/images/x.jpg',
      price_paise: 1000,
      stock_quantity: 500,
    })
    .select('id')
    .single()
    .throwOnError();
  ids.itemA = data.id;
  staff = await createStoreMember(ids.storeA, 'STAFF');
  manager = await createStoreMember(ids.storeA, 'MANAGER');
  owner = await createBrandOwner(ids.brandA);
  foreignStaff = await createStoreMember(ids.storeX, 'STAFF');
  customer = await createTestUser();
  users.push(staff, manager, owner, foreignStaff, customer);
}, 60_000);

afterAll(async () => {
  await deleteTestStores([ids.storeA, ids.storeX], [ids.brandA, ids.brandX], users);
});

describe('verify-pickup body', () => {
  it('trims whitespace, accepts an uppercase QR, and refuses 64+ characters and non-strings', async () => {
    const order = await ready();
    const code = codeOf(order.id);
    for (const typed of [` ${code} `, `\n${code}\t`, `FP1:${order.id.toUpperCase()}:${code}`]) {
      const res = await verify({ code: typed });
      expect(res.status).toBe(200);
      expect((res.body.orders as Order[]).map((o) => o.id)).toContain(order.id);
    }
    const long = `fp1:${order.id}:${code}${' '.repeat(10)}x`;
    for (const bad of [
      long,
      'f'.repeat(64),
      '1'.repeat(65),
      '12 3456',
      '',
      123456,
      null,
      ['123456'],
      {},
    ])
      expectError(await verify({ code: bad }), 400, 'VALIDATION_ERROR');
    expectError(await verify({}), 400, 'VALIDATION_ERROR');
  });

  it('ignores extra fields', async () => {
    const order = await ready();
    const res = await verify({
      code: codeOf(order.id),
      orderId: randomUUID(),
      storeId: ids.storeX,
    });
    expect(res.status).toBe(200);
    expect((res.body.orders as Order[]).map((o) => o.id)).toContain(order.id);
  });
});

describe('collect body', () => {
  it('refuses a code with spaces, a wrong length, a non-string, and MANUAL with a bad shape stays fine', async () => {
    const order = await ready();
    const code = codeOf(order.id);
    for (const bad of [` ${code}`, `${code} `, code.slice(1), `${code}0`, 'abcdef', 123456, null])
      expectError(await collect(order.id, { method: 'CODE', code: bad }), 400, 'VALIDATION_ERROR');
    for (const method of ['code', 'qr', 'manual', '', null, 1])
      expectError(await collect(order.id, { method, code }), 400, 'VALIDATION_ERROR');
    expect(await attempts(order.id)).toBe(0);
    // Extra fields are stripped: MANUAL with a junk code still collects.
    const res = await collect(order.id, { method: 'MANUAL', code: 'zzz', status: 'CANCELLED' });
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('COLLECTED');
  });
});

describe('who may collect', () => {
  it('lets a manager and the brand owner collect, and refuses another brand', async () => {
    const a = await ready();
    const b = await ready();
    const c = await ready();
    expectError(
      await collect(a.id, { method: 'CODE', code: codeOf(a.id) }, foreignStaff),
      403,
      'FORBIDDEN',
    );
    expectError(
      await collect(a.id, { method: 'CODE', code: codeOf(a.id) }, foreignStaff, ids.storeX),
      404,
      'NOT_FOUND',
    );
    expectError(await collect(a.id, { method: 'MANUAL' }, customer), 403, 'FORBIDDEN');
    const asManager = await collect(a.id, { method: 'CODE', code: codeOf(a.id) }, manager);
    const asOwner = await collect(b.id, { method: 'QR', code: codeOf(b.id) }, owner);
    expect(asManager.status).toBe(200);
    expect(asOwner.status).toBe(200);
    // The foreign attempts counted nothing and collected nothing.
    expect(await attempts(c.id)).toBe(0);
    expect((await collect(c.id, { method: 'MANUAL' }, manager)).status).toBe(200);
  });
});

describe('the code in staff-facing bodies', () => {
  it('is in none of the board, status, verify and collect responses', async () => {
    const order = await place();
    const code = codeOf(order.id);
    const bodies: unknown[] = [];
    bodies.push((await move(order.id, 'PREPARING')).body);
    bodies.push((await move(order.id, 'READY')).body);
    bodies.push((await api().get(base()).set(auth(staff))).body);
    bodies.push((await api().get(base()).set(auth(manager))).body);
    bodies.push((await api().get(base()).query({ status: 'READY' }).set(auth(owner))).body);
    bodies.push((await verify({ code })).body);
    bodies.push((await verify({ code: `fp1:${order.id}:${code}` })).body);
    bodies.push((await collect(order.id, { method: 'CODE', code })).body);
    bodies.push((await api().get(base()).set(auth(staff))).body);
    for (const body of bodies) {
      const text = JSON.stringify(body);
      expect(text).not.toContain('fp1:');
      expect(text).not.toContain(`"${code}"`);
      expect(text).not.toContain(`:${code}`);
    }
    // And where an order is present its code and QR are null.
    const orders = (bodies[2] as { orders: Order[] }).orders;
    const mine = orders.find((o) => o.id === order.id);
    expect(mine?.pickup).toEqual({ token: order.pickup.token, code: null, qrPayload: null });
  });
});

describe('cancelled orders', () => {
  it('refuses a collect with 409 and counts no failure', async () => {
    const order = await place();
    expect((await move(order.id, 'CANCELLED')).status).toBe(200);
    for (const body of [
      { method: 'CODE', code: codeOf(order.id) },
      { method: 'CODE', code: '000000' },
      { method: 'MANUAL' },
    ])
      expectError(await collect(order.id, body), 409, 'INVALID_STATUS_TRANSITION');
    expect(await attempts(order.id)).toBe(0);
  });
});

describe('the token index', () => {
  it('refuses a second order with the same token on the same store and business day', async () => {
    const order = await place();
    const { data: row } = await supabaseAdmin
      .from('orders')
      .select('business_date, pickup_token')
      .eq('id', order.id)
      .single()
      .throwOnError();
    const dup = await supabaseAdmin.from('orders').insert({
      user_id: customer.id,
      store_id: ids.storeA,
      store_name: 'Dup',
      customer_name: 'Test',
      total_paise: 1000,
      estimated_ready_at: new Date().toISOString(),
      status: 'PLACED',
      business_date: row.business_date,
      pickup_token: row.pickup_token,
    });
    expect(dup.error?.code).toBe('23505');
    // The same token at another store is fine.
    const other = await supabaseAdmin.from('orders').insert({
      user_id: customer.id,
      store_id: ids.storeX,
      store_name: 'Other',
      customer_name: 'Test',
      total_paise: 1000,
      estimated_ready_at: new Date().toISOString(),
      status: 'PLACED',
      business_date: row.business_date,
      pickup_token: row.pickup_token,
    });
    expect(other.error).toBeNull();
  });
});
