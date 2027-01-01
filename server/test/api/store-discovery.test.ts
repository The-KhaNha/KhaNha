// Local only: P12 PR 01. A store's cuisine tags and location through PATCH /api/stores/:storeId/profile, and the three
// new fields on GET /api/stores (tags, a rounded location, the popularity bucket), with the payload budget.
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POPULARITY_DAYS, POPULARITY_FLOOR } from '../../src/domain/discovery';
import { toStoreSummaryDto, type StoreWithBrand } from '../../src/utils/serializers';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { createStoreMember, deleteTestStores, expectError, type TestUser } from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
let brandId = '';
const store = { a: '', b: '' };
let manager: TestUser;
let staff: TestUser;
let otherManager: TestUser;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const profile = (user: TestUser, body: object, id = store.a) =>
  api().patch(`/api/stores/${id}/profile`).set(auth(user)).send(body);
const listed = async (id = store.a) =>
  ((await api().get('/api/stores')).body.stores as { id: string }[]).find((s) => s.id === id) as
    | { tags: string[]; location: { lat: number; lng: number } | null; popularity: number }
    | undefined;

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Discovery', slug: `discovery-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  for (const key of ['a', 'b'] as const) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `Discovery ${key} ${tag}`,
        slug: `discovery-${key}-${tag}`,
        brand_id: brandId,
        status: 'ACTIVE',
        is_open: true,
        address_line: 'Block A',
        tagline: 'Test',
        description: 'A store for store-discovery.test.ts',
      })
      .select('id')
      .single()
      .throwOnError();
    store[key] = data.id;
  }
  [manager, staff, otherManager] = await Promise.all([
    createStoreMember(store.a, 'MANAGER'),
    createStoreMember(store.a, 'STAFF'),
    createStoreMember(store.b, 'MANAGER'),
  ]);
});

afterAll(async () => {
  await supabaseAdmin.from('analytics_store_daily').delete().in('store_id', [store.a, store.b]);
  await deleteTestStores([store.a, store.b], [brandId], [manager, staff, otherManager]);
});

describe('PATCH /api/stores/:storeId/profile: tags and location', () => {
  it('saves both, stores five decimals, and the list shows them at once, to four', async () => {
    expect(await listed()).toMatchObject({ tags: [], location: null });
    const res = await profile(manager, {
      tags: ['south-indian', 'coffee'],
      location: { lat: 12.9712345, lng: 77.5945678 },
    });
    expect(res.status).toBe(200);
    expect(res.body.store).toMatchObject({
      tags: ['south-indian', 'coffee'],
      location: { lat: 12.97123, lng: 77.59457 },
    });
    // No wait for the cache's TTL: the write dropped stores:list (invalidateStore). Fails without it.
    expect(await listed()).toMatchObject({
      tags: ['south-indian', 'coffee'],
      location: { lat: 12.9712, lng: 77.5946 },
    });
  });

  it('leaves an audit row and a store.changed event naming the fields, with the caller as actor', async () => {
    const res = await profile(manager, { tags: ['tea'], location: { lat: 10.5, lng: 76.2 } });
    expect(res.status).toBe(200);
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id, changes')
      .eq('entity_id', store.a)
      .order('occurred_at', { ascending: false })
      .limit(1)
      .single()
      .throwOnError();
    expect(audit.actor_id).toBe(manager.id);
    expect(Object.keys(audit.changes as object).sort()).toEqual(['latitude', 'longitude', 'tags']);
    const { data: event } = await supabaseAdmin
      .from('domain_events')
      .select('payload')
      .eq('store_id', store.a)
      .eq('type', 'store.changed')
      .order('occurred_at', { ascending: false })
      .limit(1)
      .single()
      .throwOnError();
    expect((event.payload as { fields: string[] }).fields).toEqual([
      'latitude',
      'longitude',
      'tags',
    ]);
  });

  it('clears them with [] and null', async () => {
    expect((await profile(manager, { tags: [], location: null })).status).toBe(200);
    expect(await listed()).toMatchObject({ tags: [], location: null });
  });

  it.each([
    [{ tags: ['cafe', 'tea', 'coffee', 'pizza'] }, 'at most 3'],
    [{ tags: ['not-a-tag'] }, 'from the list'],
    [{ tags: ['cafe', 'cafe'] }, 'each tag once'],
    [{ location: { lat: 91, lng: 0 } }, 'Latitude is -90 to 90'],
    [{ location: { lat: 0, lng: -181 } }, 'Longitude is -180 to 180'],
    [{ location: { lat: 12 } }, 'Longitude must be a number'],
    [{ location: { lat: 1, lng: 1, alt: 3 } }, ''],
  ])('400 for %j', async (body, message) => {
    const res = await profile(manager, body);
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.message).toContain(message);
  });

  it('is 403 for the store’s STAFF and for another store’s manager (a listed store is visible)', async () => {
    expectError(await profile(staff, { tags: ['cafe'] }), 403, 'FORBIDDEN');
    expectError(await profile(otherManager, { tags: ['cafe'] }), 403, 'FORBIDDEN');
  });
});

describe('GET /api/stores: popularity', () => {
  const daysAgo = (n: number) => {
    const at = new Date();
    at.setUTCDate(at.getUTCDate() - n);
    return at.toISOString().slice(0, 10);
  };
  const half = POPULARITY_FLOOR / 2;
  const setRows = async (
    rows: { store_id: string; business_date: string; orders_collected: number }[],
  ) => {
    await supabaseAdmin.from('analytics_store_daily').delete().in('store_id', [store.a, store.b]);
    await supabaseAdmin.from('analytics_store_daily').insert(rows).throwOnError();
    // The bucket lives in the cached list; a profile write drops it (no write drops it for a rollup, by design).
    await profile(manager, { tags: ['cafe'] });
  };

  it('ranks stores by collected orders and never sends the count', async () => {
    await setRows([
      { store_id: store.a, business_date: daysAgo(0), orders_collected: POPULARITY_FLOOR * 100 },
      { store_id: store.b, business_date: daysAgo(0), orders_collected: POPULARITY_FLOOR - 1 },
    ]);
    const [a, b] = [await listed(store.a), await listed(store.b)];
    expect(a?.popularity).toBeGreaterThanOrEqual(1);
    expect(b?.popularity).toBe(0);
    expect(Object.values(a!)).not.toContain(POPULARITY_FLOOR * 100);
  });

  it('counts exactly seven business dates: today and the six before it', async () => {
    // Half the floor today and half on the first day inside the window: at the floor.
    await setRows([
      { store_id: store.a, business_date: daysAgo(0), orders_collected: half },
      { store_id: store.a, business_date: daysAgo(POPULARITY_DAYS - 1), orders_collected: half },
    ]);
    expect((await listed(store.a))?.popularity).toBeGreaterThanOrEqual(1);
    // The day before that is outside: below the floor.
    await setRows([
      { store_id: store.a, business_date: daysAgo(0), orders_collected: half },
      { store_id: store.a, business_date: daysAgo(POPULARITY_DAYS), orders_collected: half },
    ]);
    expect((await listed(store.a))?.popularity).toBe(0);
  });
});

describe('the list payload', () => {
  it('keeps twenty full rows under 8 KB as sent (gzipped; about 12.7 KB raw)', () => {
    const row = (i: number): StoreWithBrand =>
      ({
        id: randomUUID(),
        slug: `a-long-enough-store-slug-${i}`,
        name: `A Campus Café With A Long Name ${i}`,
        tagline: 'Coffee • Snacks • Quick Bites • Sandwiches',
        image_url: `/media/stores/${randomUUID()}/900.webp`,
        area: 'North Campus, Block C',
        brand: { id: randomUUID(), name: 'A Brand Name', slug: 'a-brand-name' },
        tags: ['south-indian', 'street-food', 'juices'],
        latitude: 12.97123,
        longitude: 77.59457,
      }) as unknown as StoreWithBrand;
    const open = {
      isOpen: true,
      openState: 'OPEN' as const,
      nextChangeAt: new Date().toISOString(),
      openLabel: 'Closes at 9:00 PM',
    };
    const rows = Array.from({ length: 20 }, (_, i) =>
      toStoreSummaryDto(row(i), open, { value: 4.3, count: 128 }, 3),
    );
    const body = JSON.stringify({ stores: rows, banner: null });
    // The wire cost: the API gzips every body of 1 KB or more (compression in app.ts).
    expect(gzipSync(body).byteLength).toBeLessThan(8 * 1024);
  });
});
