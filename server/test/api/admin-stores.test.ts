// Local only: admin stores (P7.4, P7 PR 19). An admin suspends, restores and archives a store with a reason; a
// suspended store leaves every public read and takes no new checkout, while its staff still finish the orders already
// paid (D11). The support view (D8) is read-only, carries nothing about a customer's number, and each open leaves one
// audit row naming the admin. An admin without the second factor is refused in admin-mfa.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createTestUser,
  deleteTestStores,
  deleteTestUser,
  expectError,
  testAuthMatrix,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  customer1,
  moveStatus,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();

let admin: TestUser;
// A branch of its own for archiving, which is final: the demo store must stay usable for the other suites.
let spareBrandId: string;
let spareStoreId: string;

beforeAll(async () => {
  admin = await createTestUser('ADMIN');
  const { data: brandId } = await supabaseAdmin
    .rpc('create_brand', { p_name: 'Archive Test Brand', p_slug: `archive-test-${Date.now()}` })
    .throwOnError();
  spareBrandId = brandId;
  const { data: store } = await supabaseAdmin
    .from('stores')
    .insert({
      name: 'Archive Test Branch',
      tagline: 'Test',
      description: 'Test',
      brand_id: brandId,
      slug: `archive-branch-${Date.now()}`,
      status: 'ACTIVE',
    })
    .select('id')
    .single()
    .throwOnError();
  spareStoreId = store.id;
}, 30_000);

afterAll(async () => {
  // Back to trading whatever a failed test left.
  await supabaseAdmin
    .from('stores')
    .update({ status: 'ACTIVE', status_reason: null })
    .eq('id', storeId)
    .throwOnError();
  invalidate();
  // create_brand made the brand's template store too: it goes with the branch, or the brand cannot be deleted.
  const { data: brandStores } = await supabaseAdmin
    .from('stores')
    .select('id')
    .eq('brand_id', spareBrandId)
    .throwOnError();
  await deleteTestStores(
    brandStores.map((row) => row.id),
    [spareBrandId],
    [],
  );
  await deleteTestUser(admin);
});

const as = (user: TestUser) => auth(user.token);
const move = (id: string, action: 'suspend' | 'restore' | 'archive', reason = 'Support check') =>
  api().post(`/api/admin/stores/${id}/${action}`).set(as(admin)).send({ reason });

const eventsOf = async (id: string, type: string) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('type, payload, actor')
      .eq('aggregate_id', id)
      .eq('type', type)
      .throwOnError()
  ).data;

const viewAudits = async (id: string) =>
  (
    await supabaseAdmin
      .from('audit_log')
      .select('actor_id, actor_role, store_id, entity_type, entity_id, request_id')
      .eq('action', 'admin.store_view')
      .eq('store_id', id)
      .throwOnError()
  ).data;

const listed = async () =>
  ((await api().get('/api/stores')).body.stores as { id: string }[]).map((s) => s.id);

testAuthMatrix('GET /api/admin/stores', (http) => http.get('/api/admin/stores'));
testAuthMatrix('POST /api/admin/stores/:storeId/suspend', (http) =>
  http.post('/api/admin/stores/00000000-0000-4000-8000-000000000000/suspend').send({ reason: 'x' }),
);
testAuthMatrix('GET /api/admin/stores/:storeId/view', (http) =>
  http.get('/api/admin/stores/00000000-0000-4000-8000-000000000000/view'),
);

describe('admin stores: who may', () => {
  it.each([
    ['GET /api/admin/stores', () => api().get('/api/admin/stores')],
    [
      'POST …/suspend',
      () => api().post(`/api/admin/stores/${storeId}/suspend`).send({ reason: 'No' }),
    ],
    ['GET …/view', () => api().get(`/api/admin/stores/${storeId}/view`)],
  ])('%s refuses a customer and a store member with 403', async (_label, send) => {
    expectError(await send().set(as(customer1)), 403, 'FORBIDDEN');
    const member = await createTestUser('STAFF');
    try {
      expectError(await send().set(as(member)), 403, 'FORBIDDEN');
    } finally {
      await deleteTestUser(member);
    }
  });
});

describe('GET /api/admin/stores', () => {
  it('lists branches with their brand, status and go-live checklist, never a template', async () => {
    const res = await api().get('/api/admin/stores').set(as(admin));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const stores = res.body.stores as { id: string; missing: string[]; brand: object }[];
    const spare = stores.find((s) => s.id === spareStoreId);
    expect(spare).toMatchObject({
      name: 'Archive Test Branch',
      status: 'ACTIVE',
      statusReason: null,
      statusChangedAt: null,
      brand: { id: spareBrandId, name: 'Archive Test Brand' },
    });
    // No address, hours or menu: what the owner's checklist shows.
    expect(spare?.missing).toEqual(['address', 'hours', 'menu']);
    const { data: templates } = await supabaseAdmin
      .from('stores')
      .select('id')
      .eq('is_template', true)
      .throwOnError();
    const ids = new Set(stores.map((s) => s.id));
    expect(templates.some((t) => ids.has(t.id))).toBe(false);
  });

  it('narrows by status, and refuses an unknown status or a bad cursor with 400', async () => {
    const res = await api().get('/api/admin/stores?status=DRAFT').set(as(admin));
    expect(res.status).toBe(200);
    for (const store of res.body.stores as { status: string }[]) expect(store.status).toBe('DRAFT');
    expectError(
      await api().get('/api/admin/stores?status=OPEN').set(as(admin)),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await api().get('/api/admin/stores?cursor=-1').set(as(admin)),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe('suspending and restoring a store', () => {
  it('a suspended store leaves the public reads at once, takes no checkout, and its paid order still finishes', async () => {
    const placed = await placeOrder(customer1);
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const orderId = (placed.body as { order: { id: string } }).order.id;
    // Warm every public cache the store shows in: only invalidation can make the next reads miss it.
    expect(await listed()).toContain(storeId);
    expect((await api().get(`/api/stores/${storeId}`)).status).toBe(200);
    expect((await api().get(`/api/stores/${storeId}/menu`)).status).toBe(200);

    const res = await move(storeId, 'suspend', '  Health inspection  ');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.store).toMatchObject({
      id: storeId,
      status: 'SUSPENDED',
      statusReason: 'Health inspection',
      statusChangedAt: expect.any(String),
    });

    expect(await listed()).not.toContain(storeId);
    expectError(await api().get(`/api/stores/${storeId}`), 404, 'NOT_FOUND');
    expectError(await api().get(`/api/stores/${storeId}/menu`), 404, 'NOT_FOUND');
    expectError(await api().get(`/api/stores/${storeId}/display`), 404, 'NOT_FOUND');
    expectError(await placeOrder(customer1), 404, 'NOT_FOUND');

    // D11: the store's staff keep the board and finish what was paid.
    for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const) {
      const moved = await moveStatus(orderId, status);
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    }

    const restored = await move(storeId, 'restore', 'Inspection passed');
    expect(restored.status).toBe(200);
    expect(restored.body.store).toMatchObject({
      status: 'ACTIVE',
      statusReason: 'Inspection passed',
    });
    expect(await listed()).toContain(storeId);
    expect((await api().get(`/api/stores/${storeId}/menu`)).status).toBe(200);
  });

  it('each move leaves one event naming it and the admin, never the reason; a repeat is 200 and leaves none', async () => {
    const before = (await eventsOf(storeId, 'store.suspended')).length;
    expect((await move(storeId, 'suspend', 'Private note')).status).toBe(200);
    const again = await move(storeId, 'suspend', 'Another note');
    expect(again.status).toBe(200);
    // Unchanged: the first reason stays.
    expect(again.body.store).toMatchObject({ status: 'SUSPENDED', statusReason: 'Private note' });
    const events = await eventsOf(storeId, 'store.suspended');
    expect(events).toHaveLength(before + 1);
    const last = events.at(-1);
    expect(last?.payload).toEqual({ from: 'ACTIVE', to: 'SUSPENDED' });
    expect(last?.actor).toMatchObject({ id: admin.id, role: 'ADMIN' });
    expect(JSON.stringify(events)).not.toContain('Private note');

    const restoredBefore = (await eventsOf(storeId, 'store.restored')).length;
    expect((await move(storeId, 'restore')).status).toBe(200);
    expect((await move(storeId, 'restore')).status).toBe(200);
    expect(await eventsOf(storeId, 'store.restored')).toHaveLength(restoredBefore + 1);
  });

  it('records the reason in each move’s audit row, even when it repeats the last one', async () => {
    const lastAudit = async () =>
      (
        await supabaseAdmin
          .from('audit_log')
          .select('changes, actor_id')
          .eq('action', 'store.changed')
          .eq('store_id', storeId)
          .order('id', { ascending: false })
          .limit(1)
          .single()
          .throwOnError()
      ).data;

    expect((await move(storeId, 'suspend', 'Audit reason')).status).toBe(200);
    const suspended = await lastAudit();
    expect(suspended.actor_id).toBe(admin.id);
    expect(suspended.changes).toMatchObject({
      status: ['ACTIVE', 'SUSPENDED'],
      status_reason: [expect.anything(), 'Audit reason'],
    });
    expect((await move(storeId, 'restore', 'Audit reason')).status).toBe(200);
    expect((await lastAudit()).changes).toMatchObject({
      status: ['SUSPENDED', 'ACTIVE'],
      status_reason: ['Audit reason', 'Audit reason'],
    });
  });

  it('refuses a move the store cannot make with 409, and a blank or long reason with 400', async () => {
    // Restoring a store that is live is a repeat, not a move: suspending a DRAFT one is not allowed.
    await supabaseAdmin
      .from('stores')
      .update({ status: 'DRAFT' })
      .eq('id', spareStoreId)
      .throwOnError();
    try {
      expectError(await move(spareStoreId, 'suspend'), 409, 'INVALID_STATUS_TRANSITION');
      expectError(await move(spareStoreId, 'restore'), 409, 'INVALID_STATUS_TRANSITION');
    } finally {
      await supabaseAdmin
        .from('stores')
        .update({ status: 'ACTIVE' })
        .eq('id', spareStoreId)
        .throwOnError();
      invalidate();
    }
    expectError(await move(storeId, 'suspend', '   '), 400, 'VALIDATION_ERROR');
    expectError(await move(storeId, 'suspend', 'x'.repeat(201)), 400, 'VALIDATION_ERROR');
    expectError(
      await api().post(`/api/admin/stores/${storeId}/suspend`).set(as(admin)).send({}),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('a template or an unknown store is 404', async () => {
    const { data: template } = await supabaseAdmin
      .from('stores')
      .select('id')
      .eq('brand_id', spareBrandId)
      .eq('is_template', true)
      .single()
      .throwOnError();
    for (const id of [template.id, '00000000-0000-4000-8000-000000000000']) {
      expectError(await move(id, 'suspend'), 404, 'NOT_FOUND');
      expectError(await move(id, 'archive'), 404, 'NOT_FOUND');
      expectError(await api().get(`/api/admin/stores/${id}/view`).set(as(admin)), 404, 'NOT_FOUND');
    }
  });
});

describe('archiving a store', () => {
  it('is final: a repeat is 200 with one event, and restore or suspend afterwards is 409', async () => {
    const res = await move(spareStoreId, 'archive', 'Closed for good');
    expect(res.status).toBe(200);
    expect(res.body.store).toMatchObject({ status: 'ARCHIVED', statusReason: 'Closed for good' });
    expect((await move(spareStoreId, 'archive')).status).toBe(200);
    expect(await eventsOf(spareStoreId, 'store.archived')).toHaveLength(1);
    expectError(await move(spareStoreId, 'restore'), 409, 'INVALID_STATUS_TRANSITION');
    expectError(await move(spareStoreId, 'suspend'), 409, 'INVALID_STATUS_TRANSITION');
    expect(await listed()).not.toContain(spareStoreId);
  });
});

describe('the support view (D8)', () => {
  it('shows the store, its menu and its board, with nothing about a customer number, and audits each open', async () => {
    const placed = await placeOrder(customer1);
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const orderId = (placed.body as { order: { id: string } }).order.id;
    const before = (await viewAudits(storeId)).length;

    const res = await api().get(`/api/admin/stores/${storeId}/view`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.store).toMatchObject({ id: storeId });
    expect(res.body.menu.length).toBeGreaterThan(0);
    expect((res.body.board as { id: string }[]).map((o) => o.id)).toContain(orderId);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('customerPhone');
    expect(text).not.toContain('hasPhone');
    expect(text).not.toContain('9876543210');

    expect((await api().get(`/api/admin/stores/${storeId}/view`).set(as(admin))).status).toBe(200);
    const audits = await viewAudits(storeId);
    expect(audits).toHaveLength(before + 2);
    expect(audits.at(-1)).toMatchObject({
      actor_id: admin.id,
      actor_role: 'ADMIN',
      store_id: storeId,
      entity_type: 'store',
      entity_id: storeId,
      request_id: expect.any(String),
    });
  });

  it("serves a suspended store's view too", async () => {
    expect((await move(storeId, 'suspend')).status).toBe(200);
    try {
      expect((await api().get(`/api/admin/stores/${storeId}/view`).set(as(admin))).status).toBe(
        200,
      );
    } finally {
      expect((await move(storeId, 'restore')).status).toBe(200);
    }
  });

  it("gives an admin no power on the store's own order routes: 403 whether live or suspended", async () => {
    const placed = await placeOrder(customer1);
    expect(placed.status).toBe(201);
    const orderId = (placed.body as { order: { id: string } }).order.id;
    const routes = () => [
      api().get(`/api/stores/${storeId}/orders`),
      api().get(`/api/stores/${storeId}/orders/${orderId}`),
      api().post(`/api/stores/${storeId}/orders/${orderId}/start`),
      api().post(`/api/stores/${storeId}/orders/${orderId}/reveal-phone`),
    ];
    for (const req of routes()) expectError(await req.set(as(admin)), 403, 'FORBIDDEN');
    expect((await move(storeId, 'suspend')).status).toBe(200);
    try {
      // ADMIN is a standing at every store (store.pause, audit.store), so a suspended one is still 403, not 404.
      for (const req of routes()) expectError(await req.set(as(admin)), 403, 'FORBIDDEN');
    } finally {
      expect((await move(storeId, 'restore')).status).toBe(200);
    }
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('status')
      .eq('id', orderId)
      .single()
      .throwOnError();
    expect(order.status).toBe('PLACED');
  });
});
