// Local only: the store banner (P7-B.4, P7-B PRs 15 and 16). A manager posts, edits and takes down a store's slides; an
// admin the platform's; the limit, another store's item, STAFF and an admin on a store route are refused. The public
// menu and store list carry the slides: a scheduled one appears at its start and goes at its end even from the cache,
// a write shows at once, and nothing is there while the flag is off. trending_items counts placed orders only.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BannerSlideDto, MenuResponse } from '../../src/types/api';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  createTestUser,
  deleteTestUser,
  expectError,
  testAuthMatrix,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  customer1,
  menuItem,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();

let manager: TestUser;
let admin: TestUser;
let otherStoreItem: string;

beforeAll(async () => {
  [manager, admin] = await Promise.all([
    createStoreMember(storeId, 'MANAGER'),
    createTestUser('ADMIN'),
  ]);
  const { data } = await supabaseAdmin
    .from('menu_items')
    .select('id')
    .neq('store_id', storeId)
    .limit(1)
    .maybeSingle()
    .throwOnError();
  otherStoreItem = data?.id ?? randomUUID();
});
afterEach(async () => {
  vi.useRealTimers();
  await supabaseAdmin.from('announcements').delete().eq('store_id', storeId).throwOnError();
  await supabaseAdmin.from('announcements').delete().is('store_id', null).throwOnError();
  invalidate();
});
afterAll(() => Promise.all([manager, admin].map((user) => deleteTestUser(user))));

const base = () => `/api/stores/${storeId}/announcements`;
const post = (body: object, user = manager) => api().post(base()).set(auth(user.token)).send(body);
const patch = (id: string, body: object, user = manager) =>
  api().patch(`${base()}/${id}`).set(auth(user.token)).send(body);
const remove = (id: string, user = manager) =>
  api().delete(`${base()}/${id}`).set(auth(user.token));
const special = (over: object = {}) => ({ kind: 'SPECIAL', title: "Today's special", ...over });
const banner = async () =>
  ((await api().get(`/api/stores/${storeId}/menu`)).body as MenuResponse).banner;
const postedIds = (slides: BannerSlideDto[] | undefined) =>
  (slides ?? []).filter((s) => !s.id.includes(':')).map((s) => s.id);

testAuthMatrix('GET /api/stores/:storeId/announcements', (http) =>
  http.get(`/api/stores/${randomUUID()}/announcements`),
);
testStoreIsolation(
  'PATCH /api/stores/:storeId/announcements/:id',
  (http, store, id) => http.patch(`/api/stores/${store}/announcements/${id}`).send({ title: 'Hi' }),
  async (store) => {
    const { data } = await supabaseAdmin
      .from('announcements')
      .insert({ store_id: store, kind: 'SPECIAL', title: 'Isolation' })
      .select('id')
      .single()
      .throwOnError();
    return data.id;
  },
  'MANAGER',
);

describe('a store’s slides', () => {
  it('are created, listed, changed and taken down; a repeat delete is 204 and a deleted one is 404', async () => {
    const created = await post(
      special({ body: 'Paneer roll', menuItemId: menuItem('Cold Coffee').id }),
    );
    expect(created.status).toBe(201);
    const { announcement } = created.body;
    expect(announcement).toMatchObject({
      kind: 'SPECIAL',
      title: "Today's special",
      body: 'Paneer roll',
      menuItemId: menuItem('Cold Coffee').id,
      imageUrl: null,
      endsAt: null,
    });

    const listed = await api().get(base()).set(auth(manager.token));
    expect(listed.body.announcements.map((a: { id: string }) => a.id)).toEqual([announcement.id]);

    const changed = await patch(announcement.id, {
      title: 'Holiday special',
      kind: 'HOLIDAY',
      body: '',
    });
    expect(changed.status).toBe(200);
    expect(changed.body.announcement).toMatchObject({
      title: 'Holiday special',
      kind: 'HOLIDAY',
      body: null,
    });

    expect((await remove(announcement.id)).status).toBe(204);
    expect((await remove(announcement.id)).status).toBe(204);
    expectError(await patch(announcement.id, { title: 'Back' }), 404, 'NOT_FOUND');
    expectError(await patch(randomUUID(), { title: 'x' }), 404, 'NOT_FOUND');
    expectError(await remove('not-a-uuid'), 404, 'NOT_FOUND');
    expect((await api().get(base()).set(auth(manager.token))).body.announcements).toEqual([]);
  });

  it('leaves one audit row per change, with who made it', async () => {
    const { body } = await post(special());
    const { data } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id, actor_role, store_id, changes')
      .eq('entity_type', 'announcement')
      .eq('entity_id', body.announcement.id)
      .throwOnError();
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      actor_id: manager.id,
      actor_role: 'MANAGER',
      store_id: storeId,
    });
  });

  it.each([
    [{ kind: 'COUPON', title: 'x' }, 'kind must be one of'],
    [{ kind: 'SPECIAL', title: '   ' }, 'Title is required.'],
    [{ kind: 'SPECIAL', title: 'x'.repeat(61) }, 'Title must be at most 60 characters.'],
    [
      { kind: 'SPECIAL', title: 'x', body: 'x'.repeat(201) },
      'Text must be at most 200 characters.',
    ],
    [{ kind: 'SPECIAL', title: 'x', url: 'https://example.com' }, ''],
    [
      {
        kind: 'SPECIAL',
        title: 'x',
        startsAt: '2026-12-19T10:00:00Z',
        endsAt: '2026-12-19T10:00:00Z',
      },
      'The end must be after the start.',
    ],
    // No startsAt: it starts now, so an end in the past is a 400, not a database error.
    [
      { kind: 'SPECIAL', title: 'x', endsAt: '2020-01-01T00:00:00Z' },
      'The end must be after the start.',
    ],
  ])('%j → 400', async (body, message) => {
    const res = await post(body);
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.message).toContain(message);
  });

  it('refuses an end before a kept start on an edit', async () => {
    const { body } = await post(special({ startsAt: '2030-01-01T10:00:00Z' }));
    expectError(
      await patch(body.announcement.id, { endsAt: '2029-12-31T10:00:00Z' }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('opens only the store’s own item', async () => {
    const res = await post(special({ menuItemId: otherStoreItem }));
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({ field: 'menuItemId' });
  });

  it('allows max_active_announcements not yet ended, a scheduled one counting and an ended one not', async () => {
    const ids: string[] = [];
    for (const startsAt of [undefined, undefined, '2030-01-01T10:00:00Z'])
      ids.push((await post(special({ startsAt }))).body.announcement.id);
    expectError(await post(special()), 409, 'ANNOUNCEMENT_LIMIT_REACHED');
    const ended = await post(
      special({ startsAt: '2026-01-01T10:00:00Z', endsAt: '2026-01-02T10:00:00Z' }),
    );
    expect(ended.status).toBe(201);
    expectError(
      await patch(ended.body.announcement.id, { endsAt: null }),
      409,
      'ANNOUNCEMENT_LIMIT_REACHED',
    );
    await remove(ids[0] ?? '');
    expect((await post(special())).status).toBe(201);
    // Renewing a live slide's end goes through the lock and the count; at the limit it still passes (it is not its own rival).
    const id = ids[1] ?? '';
    expect((await patch(id, { endsAt: '2031-01-01T00:00:00Z' })).status).toBe(200);
    expect((await patch(id, { endsAt: '2032-01-01T00:00:00Z' })).status).toBe(200);
  });

  it('holds the limit when posts race: exactly max_active_announcements land', async () => {
    // The seeded limit is 3 (site_settings.max_active_announcements); the trigger counts under a per-store lock.
    const results = await Promise.all(Array.from({ length: 5 }, () => post(special())));
    const statuses = results.map((res) => res.status).sort();
    expect(statuses).toEqual([201, 201, 201, 409, 409]);
    for (const res of results.filter((r) => r.status === 409))
      expect(res.body.error.code).toBe('ANNOUNCEMENT_LIMIT_REACHED');
  });

  it('are refused to STAFF and to an admin', async () => {
    const res = await post(special(), staff);
    expectError(res, 403, 'FORBIDDEN');
    expectError(await api().get(base()).set(auth(admin.token)), 403, 'FORBIDDEN');
  });
});

describe('the menu’s banner', () => {
  it('shows a scheduled slide from its start and not after its end, even from the cache', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const t0 = Date.now();
    const { data } = await supabaseAdmin
      .from('announcements')
      .insert({
        store_id: storeId,
        kind: 'SPECIAL',
        title: 'Lunch special',
        starts_at: new Date(t0 + 3_000).toISOString(),
        ends_at: new Date(t0 + 6_000).toISOString(),
      })
      .select('id')
      .single()
      .throwOnError();
    invalidate(`menu:${storeId}`);
    expect(postedIds(await banner())).toEqual([]);
    // Behind the API: the cached entry keeps the old title, so a slide showing it was built from the cache.
    await supabaseAdmin
      .from('announcements')
      .update({ title: 'Changed' })
      .eq('id', data.id)
      .throwOnError();

    vi.setSystemTime(t0 + 3_500);
    const live = await banner();
    expect(postedIds(live)).toEqual([data.id]);
    expect(live?.find((s) => s.id === data.id)?.title).toBe('Lunch special');

    vi.setSystemTime(t0 + 6_000);
    expect(postedIds(await banner())).toEqual([]);
  });

  it('shows a posted slide at once: every write drops the cached menu', async () => {
    expect(postedIds(await banner())).toEqual([]);
    const { body } = await post(special());
    expect(postedIds(await banner())).toEqual([body.announcement.id]);
    await patch(body.announcement.id, { title: 'Renamed' });
    expect((await banner())?.find((s) => s.id === body.announcement.id)?.title).toBe('Renamed');
    await remove(body.announcement.id);
    expect(postedIds(await banner())).toEqual([]);
  });

  it('is left out while the announcements flag is off', async () => {
    await post(special());
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled: false })
      .eq('key', 'announcements')
      .throwOnError();
    invalidate('feature_flags');
    try {
      const menu = (await api().get(`/api/stores/${storeId}/menu`)).body as MenuResponse;
      expect(menu).not.toHaveProperty('banner');
      expect((await api().get('/api/stores')).body).not.toHaveProperty('banner');
    } finally {
      await supabaseAdmin
        .from('feature_flags')
        .update({ enabled: true })
        .eq('key', 'announcements')
        .throwOnError();
      invalidate('feature_flags');
    }
  });

  it('never calls an old item new, names one added since, and drops it once the café switches NEW off', async () => {
    expect((await banner())?.map((s) => s.kind)).not.toContain('NEW');
    const created = await api()
      .post(`/api/stores/${storeId}/menu-items`)
      .set(auth(manager.token))
      .send({ name: 'Mango lassi', price: 60, category: 'Drinks' });
    expect(created.status).toBe(201);
    expect((await banner())?.find((s) => s.kind === 'NEW')).toMatchObject({
      title: 'New: Mango lassi',
      menuItemId: created.body.item.id,
    });
    const off = await api()
      .patch(`/api/stores/${storeId}/settings`)
      .set(auth(manager.token))
      .send({ bannerAutoOff: ['NEW'] });
    expect(off.body.settings.bannerAutoOff).toEqual(['NEW']);
    try {
      expect((await banner())?.map((s) => s.kind)).not.toContain('NEW');
    } finally {
      await api()
        .patch(`/api/stores/${storeId}/settings`)
        .set(auth(manager.token))
        .send({ bannerAutoOff: [] });
    }
  });

  it('refuses a switch that is not an automatic slide', async () => {
    const res = await api()
      .patch(`/api/stores/${storeId}/settings`)
      .set(auth(manager.token))
      .send({ bannerAutoOff: ['SPECIAL'] });
    expectError(res, 400, 'VALIDATION_ERROR');
  });
});

describe('trending_items', () => {
  const trending = async (store: string, minOrders: number) => {
    const { data } = await supabaseAdmin
      .rpc('trending_items', {
        p_store_id: store,
        p_since: new Date(Date.now() - 60 * 60_000).toISOString(),
        p_min_orders: minOrders,
        p_limit: 3,
      })
      .throwOnError();
    return data.map((row) => [row.menu_item_id, row.orders]);
  };

  it('counts placed orders per item from its threshold up, and only the store’s own', async () => {
    const coffee = menuItem('Cold Coffee').id;
    for (let i = 0; i < 2; i++) expect((await placeOrder(customer1)).status).toBe(201);
    expect(await trending(storeId, 2)).toEqual([[coffee, 2]]);
    expect(await trending(storeId, 3)).toEqual([]);
    expect(await trending(randomUUID(), 1)).toEqual([]);
  });

  it('never gives a slot to an item taken off the menu', async () => {
    const coffee = menuItem('Cold Coffee').id;
    for (let i = 0; i < 2; i++) expect((await placeOrder(customer1)).status).toBe(201);
    await supabaseAdmin
      .from('menu_items')
      .update({ archived_at: new Date().toISOString(), is_available: false })
      .eq('id', coffee)
      .throwOnError();
    try {
      expect(await trending(storeId, 1)).toEqual([]);
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ archived_at: null, is_available: true })
        .eq('id', coffee)
        .throwOnError();
    }
  });
});

describe('the platform’s notices', () => {
  const adminBase = '/api/admin/announcements';

  it('are an admin’s to post; the store list carries them at once', async () => {
    await api().get('/api/stores');
    const created = await api()
      .post(adminBase)
      .set(auth(admin.token))
      .send({ kind: 'ANNOUNCEMENT', title: 'Closed for Diwali' });
    expect(created.status).toBe(201);
    const id = created.body.announcement.id as string;
    const list = (await api().get('/api/stores')).body as { banner?: BannerSlideDto[] };
    expect(list.banner?.map((s) => s.id)).toEqual([id]);

    expect((await api().get(adminBase).set(auth(admin.token))).body.announcements).toHaveLength(1);
    const changed = await api()
      .patch(`${adminBase}/${id}`)
      .set(auth(admin.token))
      .send({ title: 'Open on Diwali' });
    expect(changed.body.announcement.title).toBe('Open on Diwali');
    expect(
      ((await api().get('/api/stores')).body as { banner: BannerSlideDto[] }).banner[0]?.title,
    ).toBe('Open on Diwali');
    expect((await api().delete(`${adminBase}/${id}`).set(auth(admin.token))).status).toBe(204);
    expect(((await api().get('/api/stores')).body as { banner: BannerSlideDto[] }).banner).toEqual(
      [],
    );
  });

  it('take no item or photo, never reach a store’s slide, and are refused to a manager', async () => {
    const res = await api()
      .post(adminBase)
      .set(auth(admin.token))
      .send({ kind: 'SPECIAL', title: 'x', menuItemId: menuItem('Cold Coffee').id });
    expectError(res, 400, 'VALIDATION_ERROR');
    const { body } = await post(special());
    expectError(
      await api()
        .patch(`${adminBase}/${body.announcement.id}`)
        .set(auth(admin.token))
        .send({ title: 'x' }),
      404,
      'NOT_FOUND',
    );
    expectError(await api().get(adminBase).set(auth(manager.token)), 403, 'FORBIDDEN');
  });
});
