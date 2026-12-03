// Local only: the board's commands (P6.4): start, ready, cancel, the order's detail with its timeline, the audited
// phone reveal and the store's own reading of the flags.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OrderStatus } from '../../src/types/enums';
import { invalidate } from '../../src/utils/cache';
import { logger } from '../../src/utils/logger';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
const store = { x: '', y: '' };
let brandId = '';
const users: TestUser[] = [];
const flagKeys: string[] = [];
let customer: TestUser;
let otherCustomer: TestUser;
let staffX: TestUser;
let managerX: TestUser;
let staffY: TestUser;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

async function insertOrder(
  storeId: string,
  status: OrderStatus = 'PLACED',
  phone: string | null = '9876543210',
): Promise<string> {
  const { data } = await supabaseAdmin
    .from('orders')
    .insert({
      user_id: customer.id,
      store_id: storeId,
      store_name: 'Staff commands test',
      customer_name: 'Test',
      customer_phone: phone,
      total_paise: 10_000,
      estimated_ready_at: new Date().toISOString(),
      status,
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

const command = (user: TestUser, storeId: string, orderId: string, name: string) =>
  api().post(`/api/stores/${storeId}/orders/${orderId}/${name}`).set(auth(user));

const eventsOf = async (orderId: string) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('type')
      .eq('aggregate_id', orderId)
      // Without an order Postgres may return the rows in any order under load.
      .order('occurred_at')
      .throwOnError()
  ).data.map((event) => event.type);

const revealsOf = async (orderId: string) =>
  (
    await supabaseAdmin
      .from('audit_log')
      .select('actor_id, actor_role, store_id, request_id')
      .eq('entity_id', orderId)
      .eq('action', 'order.phone_revealed')
      .throwOnError()
  ).data;

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Staff commands', slug: `staff-commands-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  const { data: stores } = await supabaseAdmin
    .from('stores')
    .insert(
      (['x', 'y'] as const).map((key) => ({
        name: `Staff commands ${key}`,
        slug: `staff-commands-${key}-${tag}`,
        brand_id: brandId,
        status: 'ACTIVE' as const,
        tagline: 'Test',
        description: 'A store for staff-commands.test.ts',
      })),
    )
    .select('id, slug')
    .throwOnError();
  for (const key of ['x', 'y'] as const)
    store[key] = stores.find((s) => s.slug === `staff-commands-${key}-${tag}`)?.id ?? '';
  [customer, otherCustomer, staffX, managerX, staffY] = await Promise.all([
    createTestUser(),
    createTestUser(),
    createStoreMember(store.x, 'STAFF'),
    createStoreMember(store.x, 'MANAGER'),
    createStoreMember(store.y, 'STAFF'),
  ]);
  users.push(customer, otherCustomer, staffX, managerX, staffY);
  await Promise.all([
    supabaseAdmin.from('profiles').update({ name: 'Asha Rao' }).eq('id', staffX.id).throwOnError(),
    supabaseAdmin
      .from('profiles')
      .update({ name: '  Vikram Shah' })
      .eq('id', managerX.id)
      .throwOnError(),
  ]);
}, 60_000);

afterAll(async () => {
  if (flagKeys.length) {
    await supabaseAdmin.from('feature_flags').delete().in('key', flagKeys).throwOnError();
    invalidate('feature_flags');
  }
  await deleteTestStores(Object.values(store), [brandId], users);
});

describe('POST …/orders/:orderId/start, /ready, /cancel', () => {
  it('moves the order one step each, and a repeat is 200 with no second event', async () => {
    const id = await insertOrder(store.x);
    const started = await command(staffX, store.x, id, 'start');
    expect(started.status).toBe(200);
    expect(started.body.order.status).toBe('PREPARING');
    expect((await command(staffX, store.x, id, 'start')).status).toBe(200);
    const ready = await command(managerX, store.x, id, 'ready');
    expect(ready.body.order.status).toBe('READY');
    expect(await eventsOf(id)).toEqual(['order.preparing', 'order.ready']);
  });

  it('refuses a move the order cannot make with 409, and leaves no event', async () => {
    const id = await insertOrder(store.x, 'COLLECTED');
    expectError(await command(staffX, store.x, id, 'start'), 409, 'INVALID_STATUS_TRANSITION');
    expect(await eventsOf(id)).toEqual([]);
  });

  it('cancels an order and puts nothing else in its list of events', async () => {
    const id = await insertOrder(store.x);
    const res = await command(staffX, store.x, id, 'cancel');
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('CANCELLED');
    expect(await eventsOf(id)).toEqual(['order.cancelled']);
  });

  it('is 401 signed out and 403 for a customer', async () => {
    const id = await insertOrder(store.x);
    expect((await api().post(`/api/stores/${store.x}/orders/${id}/start`)).status).toBe(401);
    expectError(await command(customer, store.x, id, 'start'), 403, 'FORBIDDEN');
  });
});

describe('the timeline', () => {
  let id = '';

  beforeAll(async () => {
    id = await insertOrder(store.x);
    // place_order emits order.placed with the customer as the actor; this suite inserts the order directly.
    await supabaseAdmin
      .from('domain_events')
      .insert({
        type: 'order.placed',
        aggregate_type: 'order',
        aggregate_id: id,
        store_id: store.x,
        payload: {},
        actor: { type: 'USER', id: customer.id, role: 'CUSTOMER' },
        occurred_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .throwOnError();
    await command(staffX, store.x, id, 'start');
    await command(managerX, store.x, id, 'ready');
  });

  it("names the store's members by first name on the board, oldest first", async () => {
    const res = await api().get(`/api/stores/${store.x}/orders/${id}`).set(auth(staffX));
    expect(res.status).toBe(200);
    expect(res.body.order.id).toBe(id);
    expect(
      (res.body.order.timeline as { type: string; by: string }[]).map(({ type, by }) => [type, by]),
    ).toEqual([
      ['placed', 'customer'],
      ['preparing', 'Asha'],
      ['ready', 'Vikram'],
    ]);
  });

  it("names nobody at the store on the owner's read", async () => {
    const res = await api().get(`/api/orders/${id}`).set(auth(customer));
    expect(res.status).toBe(200);
    expect(
      (res.body.order.timeline as { type: string; by: string }[]).map(({ type, by }) => [type, by]),
    ).toEqual([
      ['placed', 'you'],
      ['preparing', 'store'],
      ['ready', 'store'],
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/Asha|Vikram/);
  });

  it('leaves checkout events out of the timeline, for both audiences', async () => {
    const orderId = await insertOrder(store.x);
    await supabaseAdmin
      .from('domain_events')
      .insert(
        ['order.checkout_started', 'order.checkout_abandoned', 'order.placed'].map((type) => ({
          type,
          aggregate_type: 'order',
          aggregate_id: orderId,
          store_id: store.x,
          payload: {},
          actor: { type: 'USER', id: customer.id, role: 'CUSTOMER' },
        })),
      )
      .throwOnError();
    const types = (res: { body: { order: { timeline: { type: string }[] } } }) =>
      res.body.order.timeline.map((entry) => entry.type);
    expect(
      types(await api().get(`/api/stores/${store.x}/orders/${orderId}`).set(auth(staffX))),
    ).toEqual(['placed']);
    expect(types(await api().get(`/api/orders/${orderId}`).set(auth(customer)))).toEqual([
      'placed',
    ]);
  });

  it("is 404 for another customer's read of the order", async () => {
    expectError(await api().get(`/api/orders/${id}`).set(auth(otherCustomer)), 404, 'NOT_FOUND');
  });

  it('is 404 for an order the board never lists (waiting for payment)', async () => {
    const { data } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: customer.id,
        store_id: store.x,
        store_name: 'Staff commands test',
        customer_name: 'Test',
        total_paise: 10_000,
        estimated_ready_at: new Date().toISOString(),
        status: 'PENDING_PAYMENT',
        hold_expires_at: new Date(Date.now() + 600_000).toISOString(),
      })
      .select('id')
      .single()
      .throwOnError();
    expectError(
      await api().get(`/api/stores/${store.x}/orders/${data.id}`).set(auth(staffX)),
      404,
      'NOT_FOUND',
    );
  });
});

describe('POST …/orders/:orderId/reveal-phone', () => {
  it('answers the number and leaves exactly one audit row naming the member', async () => {
    const id = await insertOrder(store.x);
    const list = await api().get(`/api/stores/${store.x}/orders`).set(auth(staffX));
    expect(list.body.orders.find((order: { id: string }) => order.id === id).hasPhone).toBe(true);

    const res = await api()
      .post(`/api/stores/${store.x}/orders/${id}/reveal-phone`)
      .set(auth(staffX))
      .set('X-Request-Id', `reveal-${tag}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ phone: '9876543210' });
    expect(await revealsOf(id)).toEqual([
      { actor_id: staffX.id, actor_role: 'STAFF', store_id: store.x, request_id: `reveal-${tag}` },
    ]);
  });

  it('answers null for an order without a number, and audits nothing', async () => {
    const id = await insertOrder(store.x, 'PLACED', null);
    const res = await api()
      .post(`/api/stores/${store.x}/orders/${id}/reveal-phone`)
      .set(auth(staffX));
    expect(res.body).toEqual({ phone: null });
    expect(await revealsOf(id)).toEqual([]);
  });

  it('is 403 for a customer, and audits nothing', async () => {
    const id = await insertOrder(store.x);
    expectError(
      await api().post(`/api/stores/${store.x}/orders/${id}/reveal-phone`).set(auth(customer)),
      403,
      'FORBIDDEN',
    );
    expect(await revealsOf(id)).toEqual([]);
  });
});

describe('an ADMIN profile with no membership', () => {
  it('cannot reveal a phone number or read the board order (admin has no staff powers), and audits nothing', async () => {
    const admin = await createTestUser('ADMIN');
    users.push(admin);
    const id = await insertOrder(store.x);
    expectError(
      await api().post(`/api/stores/${store.x}/orders/${id}/reveal-phone`).set(auth(admin)),
      403,
      'FORBIDDEN',
    );
    expectError(
      await api().get(`/api/stores/${store.x}/orders/${id}`).set(auth(admin)),
      403,
      'FORBIDDEN',
    );
    expect(await revealsOf(id)).toEqual([]);
  });
});

describe('GET /api/stores/:storeId/features', () => {
  it('turns on a flag limited to this store, which /api/config reports off', async () => {
    const key = `test_${randomUUID().replaceAll('-', '')}`;
    flagKeys.push(key);
    await supabaseAdmin
      .from('feature_flags')
      .insert({
        key,
        description: 'A flag for staff-commands.test.ts',
        enabled: true,
        client_visible: true,
        rules: { storeIds: [store.x] },
      })
      .throwOnError();
    invalidate('feature_flags');

    const atX = await api().get(`/api/stores/${store.x}/features`).set(auth(staffX));
    expect(atX.status).toBe(200);
    expect(atX.body.features[key]).toBe(true);
    const atY = await api().get(`/api/stores/${store.y}/features`).set(auth(staffY));
    expect(atY.body.features[key]).toBe(false);
    expect((await api().get('/api/config')).body.features[key]).toBe(false);
  });

  it('is 503 when the flags cannot be read, never a quiet "nothing on" (the board keeps its saved copy)', async () => {
    invalidate('feature_flags');
    const realFrom = supabaseAdmin.from.bind(supabaseAdmin) as unknown as (
      table: string,
    ) => unknown;
    const fake = (table: string) => {
      if (table === 'feature_flags') throw new Error('flags table unreachable');
      return realFrom(table);
    };
    const spy = vi
      .spyOn(supabaseAdmin, 'from')
      .mockImplementation(fake as unknown as typeof supabaseAdmin.from);
    // The board retries every poll while this fails: only the first failure of the outage may log at error.
    const children: ReturnType<typeof logger.child>[] = [];
    const realChild = logger.child.bind(logger);
    vi.spyOn(logger, 'child').mockImplementation((...args) => {
      const child = realChild(...args);
      vi.spyOn(child, 'error');
      children.push(child);
      return child;
    });
    try {
      const res = await api().get(`/api/stores/${store.x}/features`).set(auth(staffX));
      expectError(res, 503, 'UPSTREAM_UNAVAILABLE');
      expectError(
        await api().get(`/api/stores/${store.x}/features`).set(auth(staffX)),
        503,
        'UPSTREAM_UNAVAILABLE',
      );
      const errors = children
        .flatMap((child) => vi.mocked(child.error).mock.calls)
        .filter(([, message]) => message === 'Request failed');
      expect(errors).toHaveLength(1);
      // The app-start config still fails closed, as before.
      expect((await api().get('/api/config')).status).toBe(200);
    } finally {
      spy.mockRestore();
      vi.mocked(logger.child).mockRestore();
      invalidate('feature_flags');
      // One good read ends the outage, so the next one logs at error again.
      await api().get(`/api/stores/${store.x}/features`).set(auth(staffX));
    }
  });

  it('is 403 for a customer', async () => {
    expectError(
      await api().get(`/api/stores/${store.x}/features`).set(auth(customer)),
      403,
      'FORBIDDEN',
    );
  });
});

describe('the number reaches a member only through reveal-phone', () => {
  // P6 PR 5: no order payload carries the number, only whether there is one. Every store answer is checked, the list
  // and the hand-over included, so a regression that puts it back anywhere fails here.
  it('is in no store payload (list, detail, commands, collect), which still say it exists', async () => {
    const id = await insertOrder(store.x);
    const bodies = [
      (await api().get(`/api/stores/${store.x}/orders`).set(auth(staffX))).body,
      (await api().get(`/api/stores/${store.x}/orders/${id}`).set(auth(staffX))).body,
    ];
    for (const name of ['start', 'ready'])
      bodies.push((await command(staffX, store.x, id, name)).body);
    bodies.push(
      (
        await api()
          .post(`/api/stores/${store.x}/orders/${id}/collect`)
          .set(auth(staffX))
          .send({ method: 'MANUAL' })
      ).body,
    );
    const listed = (bodies[0].orders as { id: string }[]).find((o) => o.id === id);
    for (const order of [listed, ...bodies.slice(1).map((b) => b.order)]) {
      expect(order).toMatchObject({ id, hasPhone: true });
      expect(order).not.toHaveProperty('customerPhone');
    }
    for (const body of bodies) expect(JSON.stringify(body)).not.toContain('9876543210');
    expect(await revealsOf(id)).toEqual([]);
  });

  it("is not in the owner's own read either: nothing there shows it", async () => {
    const id = await insertOrder(store.x);
    const res = await api().get(`/api/orders/${id}`).set(auth(customer));
    expect(res.body.order).toMatchObject({ id, hasPhone: true });
    expect(res.body.order).not.toHaveProperty('customerPhone');
  });

  it('is 404 for an order the board never lists, and audits nothing', async () => {
    const { data } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: customer.id,
        store_id: store.x,
        store_name: 'Staff commands test',
        customer_name: 'Test',
        customer_phone: '9876543210',
        total_paise: 10_000,
        estimated_ready_at: new Date().toISOString(),
        status: 'PENDING_PAYMENT',
        hold_expires_at: new Date(Date.now() + 600_000).toISOString(),
      })
      .select('id')
      .single()
      .throwOnError();
    expectError(
      await api().post(`/api/stores/${store.x}/orders/${data.id}/reveal-phone`).set(auth(staffX)),
      404,
      'NOT_FOUND',
    );
    expect(await revealsOf(data.id)).toEqual([]);
  });
});

for (const name of ['start', 'ready', 'cancel'])
  testStoreIsolation(
    `POST /api/stores/:storeId/orders/:orderId/${name}`,
    (http, storeId, orderId) => http.post(`/api/stores/${storeId}/orders/${orderId}/${name}`),
    (storeId) => insertOrder(storeId, name === 'ready' ? 'PREPARING' : 'PLACED'),
  );
testStoreIsolation(
  'GET /api/stores/:storeId/orders/:orderId',
  (http, storeId, orderId) => http.get(`/api/stores/${storeId}/orders/${orderId}`),
  (storeId) => insertOrder(storeId),
);
testStoreIsolation(
  'POST /api/stores/:storeId/orders/:orderId/reveal-phone',
  (http, storeId, orderId) => http.post(`/api/stores/${storeId}/orders/${orderId}/reveal-phone`),
  (storeId) => insertOrder(storeId),
);
