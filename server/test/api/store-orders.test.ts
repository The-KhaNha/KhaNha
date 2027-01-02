// Local only: the store-scoped order routes (P2.3) on their own brand and stores, the tenant matrix on each, and the
// old routes scoped to the caller's stores (the cross-store read P2 PR 04 closed).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OTHERS_CATEGORY } from '../../src/schemas/menuItem.schema';
import { MAX_ITEM_LINES_HARD } from '../../src/schemas/order.schema';
import { ORDER_STATUSES, type OrderStatus } from '../../src/types/enums';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createBrandOwner,
  createStoreMember,
  createTestUser,
  deleteTestStores,
  oldestStoreId,
  testStoreIsolation,
  type TestUser,
  expectError,
  MOVE_TARGETS,
  moveOrder,
} from '../setup/helpers';
import { paidOrderRequest } from '../setup/payments';

const tag = randomUUID().slice(0, 8);
const store = { x: '', y: '', draft: '' };
let brandId = '';
const users: TestUser[] = [];
let customer: TestUser;
let staffX: TestUser;
let managerX: TestUser;
let staffBoth: TestUser;
let legacyStaff: TestUser;
let owner: TestUser;

const HOLD_MS = 10 * 60 * 1000;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

/** An order at `storeId` in `status`, written directly: these suites test who may see and move it, not placing it. */
async function insertOrder(storeId: string, status: OrderStatus = 'PLACED'): Promise<string> {
  const { data } = await supabaseAdmin
    .from('orders')
    .insert({
      user_id: customer.id,
      store_id: storeId,
      store_name: 'Store orders test',
      customer_name: 'Test',
      total_paise: 10_000,
      estimated_ready_at: new Date().toISOString(),
      status,
      // An unpaid order always has a hold (orders_pending_payment_has_hold).
      hold_expires_at:
        status === 'PENDING_PAYMENT' ? new Date(Date.now() + HOLD_MS).toISOString() : null,
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

const listIds = async (user: TestUser, storeId: string, query = '') => {
  const res = await api().get(`/api/stores/${storeId}/orders${query}`).set(auth(user));
  expect(res.status).toBe(200);
  return (res.body.orders as { id: string }[]).map((order) => order.id);
};

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Store orders', slug: `store-orders-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  const row = (key: keyof typeof store) => ({
    name: `Store orders ${key}`,
    slug: `store-orders-${key}-${tag}`,
    brand_id: brandId,
    status: key === 'draft' ? ('DRAFT' as const) : ('ACTIVE' as const),
    tagline: 'Test',
    description: 'A store for store-orders.test.ts',
  });
  const { data: stores } = await supabaseAdmin
    .from('stores')
    .insert([row('x'), row('y'), row('draft')])
    .select('id, slug')
    .throwOnError();
  for (const key of ['x', 'y', 'draft'] as const)
    store[key] = stores.find((s) => s.slug === `store-orders-${key}-${tag}`)?.id ?? '';
  customer = await createTestUser();
  staffX = await createStoreMember(store.x, 'STAFF');
  managerX = await createStoreMember(store.x, 'MANAGER');
  staffBoth = await createStoreMember(store.x, 'STAFF');
  await supabaseAdmin
    .from('store_memberships')
    .insert({ user_id: staffBoth.id, store_id: store.y, role: 'STAFF' })
    .throwOnError();
  legacyStaff = await createTestUser('STAFF');
  owner = await createBrandOwner(brandId);
  users.push(customer, staffX, managerX, staffBoth, legacyStaff, owner);
}, 60_000);

afterAll(() => deleteTestStores(Object.values(store), [brandId], users));

describe('GET /api/stores/:storeId/orders', () => {
  it("lists only that store's orders, and a member of two stores sees each separately", async () => {
    const [atX, atY] = await Promise.all([insertOrder(store.x), insertOrder(store.y)]);
    const x = await listIds(staffX, store.x);
    expect(x).toContain(atX);
    expect(x).not.toContain(atY);
    const both = { x: await listIds(staffBoth, store.x), y: await listIds(staffBoth, store.y) };
    expect(both.x).toContain(atX);
    expect(both.x).not.toContain(atY);
    expect(both.y).toContain(atY);
    expect(both.y).not.toContain(atX);
  });

  it('narrows by ?status=, and refuses an unknown status with 400', async () => {
    const ready = await insertOrder(store.x, 'READY');
    const placed = await insertOrder(store.x);
    const readyIds = await listIds(owner, store.x, '?status=READY');
    expect(readyIds).toContain(ready);
    expect(readyIds).not.toContain(placed);
    const bad = await api().get(`/api/stores/${store.x}/orders?status=LOST`).set(auth(staffX));
    expectError(bad, 400, 'VALIDATION_ERROR');
  });

  it('never lists an unpaid or abandoned order, on the board or in the history; its owner still reads it by id', async () => {
    const [waiting, expired, pending, abandoned] = await Promise.all(
      (['AWAITING_ACCEPTANCE', 'EXPIRED', 'PENDING_PAYMENT', 'ABANDONED'] as const).map((s) =>
        insertOrder(store.x, s),
      ),
    );
    const board = await listIds(staffX, store.x);
    expect(board).toEqual(expect.arrayContaining([waiting, expired]));
    expect(board).not.toContain(pending);
    expect(board).not.toContain(abandoned);
    expect(await listIds(staffX, store.x, '?status=PENDING_PAYMENT')).toEqual([]);
    expect(await listIds(staffX, store.x, '?status=ABANDONED')).toEqual([]);

    const history = async (query = '') => {
      const res = await api().get(`/api/orders${query}`).set(auth(customer));
      expect(res.status).toBe(200);
      return (res.body.orders as { id: string }[]).map((order) => order.id);
    };
    const mine = await history();
    expect(mine).toEqual(expect.arrayContaining([waiting, expired]));
    expect(mine).not.toContain(pending);
    expect(mine).not.toContain(abandoned);
    expect(await history('?status=PENDING_PAYMENT')).toEqual([]);

    const own = await api().get(`/api/orders/${pending}`).set(auth(customer));
    expect(own.status).toBe(200);
    expect(own.body.order.status).toBe('PENDING_PAYMENT');
  });

  // AWAITING_ACCEPTANCE is an active state and EXPIRED a finished one: ?status= takes a different query for each.
  it.each(['AWAITING_ACCEPTANCE', 'EXPIRED'] as const)(
    '?status=%s lists only that status, newest first',
    async (status) => {
      const first = await insertOrder(store.x, status);
      const second = await insertOrder(store.x, status);
      const other = await insertOrder(store.x, status === 'EXPIRED' ? 'READY' : 'PLACED');
      const ids = await listIds(staffX, store.x, `?status=${status}`);
      expect(ids.filter((id) => id === first || id === second)).toEqual([second, first]);
      expect(ids).not.toContain(other);
      const { data: rows } = await supabaseAdmin
        .from('orders')
        .select('status')
        .in('id', ids)
        .throwOnError();
      expect(new Set(rows.map((r) => r.status))).toEqual(new Set([status]));
    },
  );

  it("a customer's history ?status= filters by a listed new status and returns nothing for ABANDONED", async () => {
    const expired = await insertOrder(store.x, 'EXPIRED');
    const abandoned = await insertOrder(store.x, 'ABANDONED');
    const history = async (query: string) => {
      const res = await api().get(`/api/orders${query}`).set(auth(customer));
      expect(res.status).toBe(200);
      return res.body.orders as { id: string; status: string }[];
    };
    const mine = await history('?status=EXPIRED');
    expect(mine.map((o) => o.id)).toContain(expired);
    expect(new Set(mine.map((o) => o.status))).toEqual(new Set(['EXPIRED']));
    expect(await history('?status=ABANDONED')).toEqual([]);
    const own = await api().get(`/api/orders/${abandoned}`).set(auth(customer));
    expect(own.status).toBe(200);
  });

  it("carries the store's live slug on each order", async () => {
    const id = await insertOrder(store.x);
    const res = await api().get(`/api/stores/${store.x}/orders`).set(auth(staffX));
    const order = (res.body.orders as { id: string; store: object }[]).find((o) => o.id === id);
    expect(order?.store).toEqual({
      id: store.x,
      name: 'Store orders test',
      slug: `store-orders-x-${tag}`,
      // The store's zone, for the order's pickup and cancel times on the client (TODO 36).
      timezone: 'Asia/Kolkata',
    });
  });
});

describe('the prep order (P7-B.8)', () => {
  type Prep = { position: number; batch: { kind: string; label: string; quantity: number } | null };
  const dish: Record<string, string> = {};

  beforeAll(async () => {
    const { data } = await supabaseAdmin
      .from('menu_items')
      .insert(
        ['A', 'B', 'C'].map((name) => ({
          store_id: store.y,
          name: `Dish ${name}`,
          description: 'Test',
          category: name === 'C' ? OTHERS_CATEGORY : `Category ${name}`,
          price_paise: 10_000,
        })),
      )
      .select('id, name')
      .throwOnError();
    for (const item of data) dish[item.name.slice(-1)] = item.id;
  });

  /** A PLACED order of one unit of `name` at store y, placed `minutesAgo`. */
  async function order(name: string, minutesAgo: number) {
    const id = await insertOrder(store.y);
    await supabaseAdmin
      .from('orders')
      .update({ created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() })
      .eq('id', id)
      .throwOnError();
    await supabaseAdmin
      .from('order_items')
      .insert({
        order_id: id,
        line_number: 1,
        menu_item_id: dish[name] ?? '',
        name: `Dish ${name}`,
        category: name === 'C' ? OTHERS_CATEGORY : `Category ${name}`,
        unit_price_paise: 10_000,
        quantity: 1,
        reserved_quantity: 0,
        line_total_paise: 10_000,
      })
      .throwOnError();
    return id;
  }
  const board = async (query = '') => {
    const res = await api().get(`/api/stores/${store.y}/orders${query}`).set(auth(staffBoth));
    expect(res.status).toBe(200);
    return new Map(
      (res.body.orders as { id: string; prep: Prep | null }[]).map((o) => [o.id, o.prep]),
    );
  };
  const group = async (prepGroupMinutes: number) => {
    const res = await api()
      .patch(`/api/stores/${store.y}/settings`)
      .set(auth(owner))
      .send({ prepGroupMinutes });
    expect(res.status).toBe(200);
  };
  beforeEach(() => supabaseAdmin.from('orders').delete().eq('store_id', store.y).throwOnError());

  it('lines A, B, A up as A, A, B with the batch named, and turns off at 0 on the next read', async () => {
    const a1 = await order('A', 4);
    const b = await order('B', 3);
    const a2 = await order('A', 2);
    const batch = { kind: 'ITEM', label: 'Dish A', quantity: 2 };
    for (const query of ['', '?status=PLACED']) {
      const prep = await board(query);
      expect(prep.get(a1)).toEqual({ position: 0, batch });
      expect(prep.get(a2)).toEqual({ position: 1, batch });
      expect(prep.get(b)).toEqual({ position: 2, batch: null });
    }
    await group(0);
    const off = await board();
    expect([a1, b, a2].map((id) => off.get(id))).toEqual(
      [0, 1, 2].map((position) => ({ position, batch: null })),
    );
    await group(5);
  });

  it('keeps orders placed further apart oldest first', async () => {
    const ids = [await order('A', 14), await order('B', 8), await order('A', 2)];
    const prep = await board();
    expect(ids.map((id) => prep.get(id))).toEqual(
      [0, 1, 2].map((position) => ({ position, batch: null })),
    );
  });

  it('leaves an order being prepared out of the line and the batch', async () => {
    const started = await order('A', 3);
    const waiting = await order('A', 2);
    expect(
      (await moveOrder(api(), store.y, started, 'PREPARING').set(auth(staffBoth))).status,
    ).toBe(200);
    const prep = await board();
    expect(prep.get(started)).toBeNull();
    expect(prep.get(waiting)).toEqual({ position: 0, batch: null });
  });

  it("counts only its own store, and never appears in the customer's own orders", async () => {
    await insertOrder(store.x);
    const id = await order('A', 1);
    expect((await board()).get(id)?.position).toBe(0);
    const mine = await api().get('/api/orders').set(auth(customer));
    expect((mine.body.orders as { id: string }[]).find((o) => o.id === id)).not.toHaveProperty(
      'prep',
    );
  });

  it('two different dishes under "Others" have nothing in common', async () => {
    const { data } = await supabaseAdmin
      .from('menu_items')
      .insert({
        store_id: store.y,
        name: 'Dish D',
        description: 'Test',
        category: OTHERS_CATEGORY,
        price_paise: 10_000,
      })
      .select('id')
      .single()
      .throwOnError();
    const c = await order('C', 3);
    dish.C = data.id;
    const d = await order('C', 2);
    const prep = await board();
    expect([prep.get(c)?.batch, prep.get(d)?.batch]).toEqual([null, null]);
  });
});

describe("the board's commands: POST /api/stores/:storeId/orders/:orderId/accept|reject|start|ready|cancel|collect", () => {
  // Every status, the payment states (P5) included: accept and reject (P5 PR 14) are the staff's only way out of
  // AWAITING_ACCEPTANCE; a late collection (EXPIRED → COLLECTED) came with PR 18.
  const ALL = ORDER_STATUSES;
  const NEXT: Record<OrderStatus, OrderStatus[]> = {
    PLACED: ['PREPARING', 'CANCELLED'],
    PREPARING: ['READY', 'CANCELLED'],
    READY: ['COLLECTED'],
    COLLECTED: [],
    CANCELLED: [],
    PENDING_PAYMENT: [],
    AWAITING_ACCEPTANCE: ['PLACED', 'REJECTED'],
    REJECTED: [],
    EXPIRED: ['COLLECTED'],
    ABANDONED: [],
  };
  // A repeat of a transition that already happened is 200 unchanged; only a status some move leads to has one
  // (PLACED → PLACED is not a transition).
  const ok = (from: OrderStatus, to: OrderStatus) =>
    NEXT[from].includes(to) || (from === to && ALL.some((s) => NEXT[s].includes(to)));
  // Only the statuses a command moves to (accept's PLACED and reject's REJECTED among them).
  const pairs = ALL.flatMap((from) =>
    MOVE_TARGETS.map((to): [OrderStatus, OrderStatus] => [from, to]),
  );

  it.each(pairs)('%s → %s', async (from, to) => {
    const id = await insertOrder(store.x, from);
    const res = await moveOrder(api(), store.x, id, to).set(auth(staffX));
    if (ok(from, to)) {
      expect(res.status).toBe(200);
      expect(res.body.order.status).toBe(to);
    } else {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    }
  });

  it("another store's order through this store's route is 404, even for a member of both", async () => {
    const atY = await insertOrder(store.y);
    const res = await moveOrder(api(), store.x, atY, 'PREPARING').set(auth(staffBoth));
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it("records the caller's store role as the audit row's actor_role", async () => {
    const id = await insertOrder(store.x);
    const res = await moveOrder(api(), store.x, id, 'PREPARING').set(auth(managerX));
    expect(res.status).toBe(200);
    const { data: rows } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id, actor_role, store_id')
      .eq('entity_id', id)
      .eq('action', 'order.status_changed')
      .throwOnError();
    expect(rows).toEqual([{ actor_id: managerX.id, actor_role: 'MANAGER', store_id: store.x }]);
  });

  // The owner has no membership row: the role comes from the brand, not from store_memberships, and the profile is a
  // CUSTOMER, so a lost store role would show here as CUSTOMER.
  it("records a brand owner moving an order as the audit row's actor_role OWNER", async () => {
    const id = await insertOrder(store.x);
    const res = await moveOrder(api(), store.x, id, 'PREPARING').set(auth(owner));
    expect(res.status).toBe(200);
    const { data: rows } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id, actor_role, store_id')
      .eq('entity_id', id)
      .eq('action', 'order.status_changed')
      .throwOnError();
    expect(rows).toEqual([{ actor_id: owner.id, actor_role: 'OWNER', store_id: store.x }]);
  });
});

testStoreIsolation('GET /api/stores/:storeId/orders', (http, storeId) =>
  http.get(`/api/stores/${storeId}/orders`),
);
testStoreIsolation(
  'POST /api/stores/:storeId/orders/:orderId/start',
  (http, storeId, orderId) => moveOrder(http, storeId, orderId, 'PREPARING'),
  (storeId) => insertOrder(storeId),
);

describe('an order of a store the caller does not work at', () => {
  it("another store's order is 404 on GET /api/orders/:id and 403 on the store status route", async () => {
    const elsewhere = await insertOrder(store.y);
    const read = await api().get(`/api/orders/${elsewhere}`).set(auth(legacyStaff));
    expectError(read, 404, 'NOT_FOUND');
    const move = await moveOrder(api(), store.y, elsewhere, 'PREPARING').set(auth(legacyStaff));
    expectError(move, 403, 'FORBIDDEN');
    const { data } = await supabaseAdmin
      .from('orders')
      .select('status')
      .eq('id', elsewhere)
      .single()
      .throwOnError();
    expect(data.status).toBe('PLACED');
  });

  it("the brand's owner and the store's staff may read its order; the customer who placed it too", async () => {
    const id = await insertOrder(store.x);
    for (const user of [owner, staffX, customer]) {
      const res = await api().get(`/api/orders/${id}`).set(auth(user));
      expect(res.status).toBe(200);
    }
    const stranger = await api().get(`/api/orders/${id}`).set(auth(legacyStaff));
    expectError(stranger, 404, 'NOT_FOUND');
  });
});

describe('POST /api/orders with a storeId', () => {
  let item: { id: string; price_paise: number };
  beforeAll(async () => {
    const { data } = await supabaseAdmin
      .from('menu_items')
      .select('id, price_paise')
      .eq('store_id', await oldestStoreId())
      .eq('is_available', true)
      .is('stock_quantity', null)
      .order('id')
      .limit(1)
      .single()
      .throwOnError();
    item = data;
  });
  const place = (storeId: unknown) =>
    paidOrderRequest()
      .set(auth(customer))
      .send({
        customerPhone: '9876543210',
        storeId,
        items: [{ menuItemId: item.id, quantity: 1 }],
      });

  it("orders at the named store, with that store's slug", async () => {
    const oldest = await oldestStoreId();
    const res = await place(oldest);
    expect(res.status).toBe(201);
    expect(res.body.order.store.id).toBe(oldest);
    expect(res.body.order.store.slug).toEqual(expect.any(String));
  });

  it("another store's item is not on this store's menu: 400 ITEM_NOT_FOUND, never a cross-store order", async () => {
    const res = await place(store.x);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ITEM_NOT_FOUND');
  });

  it.each([
    ['a DRAFT store', () => store.draft],
    ['an unknown store', () => randomUUID()],
  ])('%s → 404', async (_label, storeId) => {
    const res = await place(storeId());
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('the same idempotencyKey at another store is 409 IDEMPOTENCY_KEY_REUSED, never a replay', async () => {
    const idempotencyKey = randomUUID();
    const send = (storeId: string) =>
      paidOrderRequest()
        .set(auth(customer))
        .send({
          customerPhone: '9876543210',
          storeId,
          idempotencyKey,
          items: [{ menuItemId: item.id, quantity: 1 }],
        });
    expect((await send(await oldestStoreId())).status).toBe(201);
    const again = await send(store.x);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('a DRAFT store answers like an unknown one whatever else is wrong (too many lines, a reused key)', async () => {
    // One line over the site setting (the schema's own cap is higher), so only createOrder can refuse it.
    const { data: settings } = await supabaseAdmin
      .from('site_settings')
      .select('max_lines_per_order')
      .single()
      .throwOnError();
    expect(settings.max_lines_per_order + 1).toBeLessThanOrEqual(MAX_ITEM_LINES_HARD);
    const lines = Array.from({ length: settings.max_lines_per_order + 1 }, () => ({
      menuItemId: randomUUID(),
      quantity: 1,
    }));
    const idempotencyKey = randomUUID();
    const reuse = (storeId: string) =>
      paidOrderRequest()
        .set(auth(customer))
        .send({
          customerPhone: '9876543210',
          storeId,
          idempotencyKey,
          items: [{ menuItemId: item.id, quantity: 1 }],
        });
    expect((await reuse(await oldestStoreId())).status).toBe(201);
    const answer = async (storeId: string) => {
      const many = await paidOrderRequest().set(auth(customer)).send({ storeId, items: lines });
      const key = await reuse(storeId);
      for (const res of [many, key]) {
        expectError(res, 404, 'NOT_FOUND');
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
      return [many.status, many.body, key.status, key.body];
    };
    expect(await answer(store.draft)).toEqual(await answer(randomUUID()));
  });

  it('a storeId that is not a uuid → 400 VALIDATION_ERROR', async () => {
    const res = await place('campus-cafe');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
