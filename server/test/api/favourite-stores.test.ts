// Local only: P12 PR 04, My restaurants. GET, PUT and DELETE /api/me/favourite-stores/:storeId, add_favourite_store's
// cap under concurrency, favourite_stores_of's suggestion, the flag, and account deletion.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { useFlag } from '../setup/flags';
import {
  createTestUser,
  deleteOrders,
  deleteTestStores,
  expectError,
  resetSiteSettings,
  testAuthMatrix,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
let brandId = '';
const stores: Record<'a' | 'b' | 'c' | 'draft' | 'suspended' | 'archived' | 'template', string> = {
  a: '',
  b: '',
  c: '',
  draft: '',
  suspended: '',
  archived: '',
  template: '',
};
let customer: TestUser;
let other: TestUser;
const DAY = 24 * 60 * 60 * 1000;

useFlag('discovery', true);

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const list = (user: TestUser) => api().get('/api/me/favourite-stores').set(auth(user));
const add = (user: TestUser, id: string) =>
  api().put(`/api/me/favourite-stores/${id}`).set(auth(user)).send();
const remove = (user: TestUser, id: string) =>
  api().delete(`/api/me/favourite-stores/${id}`).set(auth(user)).send();
const rows = async (userId: string) =>
  (
    await supabaseAdmin
      .from('favourite_stores')
      .select('store_id')
      .eq('user_id', userId)
      .throwOnError()
  ).data.map((row) => row.store_id);
const setCap = (cap: number) =>
  supabaseAdmin
    .from('site_settings')
    .update({ max_favourite_stores: cap })
    .eq('id', true)
    .throwOnError()
    .then(() => invalidate('site_settings'));

async function collected(user: TestUser, storeId: string, ageDays = 0) {
  const at = new Date(Date.now() - ageDays * DAY).toISOString();
  await supabaseAdmin
    .from('orders')
    .insert({
      user_id: user.id,
      store_id: storeId,
      store_name: 'Favourites',
      customer_name: 'Test',
      total_paise: 1000,
      estimated_ready_at: at,
      created_at: at,
      status: 'COLLECTED',
    })
    .throwOnError();
}

beforeAll(async () => {
  await resetSiteSettings();
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Favourites', slug: `favourites-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  const kinds = {
    a: { status: 'ACTIVE' },
    b: { status: 'ACTIVE' },
    c: { status: 'ACTIVE' },
    draft: { status: 'DRAFT' },
    suspended: { status: 'SUSPENDED' },
    archived: { status: 'ARCHIVED' },
    template: { status: 'DRAFT', is_template: true },
  } as const;
  for (const [key, extra] of Object.entries(kinds)) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `Favourites ${key}`,
        slug: `favourites-${key}-${tag}`,
        brand_id: brandId,
        tagline: 'Test',
        description: 'A store for favourite-stores.test.ts',
        ...extra,
      })
      .select('id')
      .single()
      .throwOnError();
    stores[key as keyof typeof stores] = data.id;
  }
  [customer, other] = await Promise.all([createTestUser(), createTestUser()]);
});

afterAll(async () => {
  await resetSiteSettings();
  const ids = Object.values(stores);
  await deleteOrders('store_id', ids);
  await deleteTestStores(ids, [brandId], [customer, other]);
});

testAuthMatrix('GET /api/me/favourite-stores', (req) => req.get('/api/me/favourite-stores'));

describe('PUT and DELETE /api/me/favourite-stores/:storeId', () => {
  it('adds and removes idempotently, 204 each time, newest first, private and unstored', async () => {
    expect((await add(customer, stores.a)).status).toBe(204);
    expect((await add(customer, stores.a)).status).toBe(204);
    expect((await add(customer, stores.b)).status).toBe(204);
    expect(await rows(customer.id)).toHaveLength(2);
    const res = await list(customer);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.storeIds).toEqual([stores.b, stores.a]);
    expect((await remove(customer, stores.b)).status).toBe(204);
    expect((await remove(customer, stores.b)).status).toBe(204);
    expect((await list(customer)).body.storeIds).toEqual([stores.a]);
  });

  it.each(['draft', 'suspended', 'archived', 'template'] as const)(
    'is 404 for a %s store',
    async (kind) => {
      expectError(await add(customer, stores[kind]), 404, 'NOT_FOUND');
    },
  );

  it('is 404 for an unknown or malformed id', async () => {
    expectError(await add(customer, randomUUID()), 404, 'NOT_FOUND');
    expectError(await add(customer, 'not-a-uuid'), 404, 'NOT_FOUND');
    expectError(await remove(customer, 'not-a-uuid'), 404, 'NOT_FOUND');
  });

  it('keeps each account to its own list', async () => {
    await add(customer, stores.a);
    expect((await list(other)).body.storeIds).toEqual([]);
    expect((await remove(other, stores.a)).status).toBe(204);
    expect(await rows(customer.id)).toContain(stores.a);
  });

  it('lets a store that stopped being listed be removed, and keeps counting it', async () => {
    await supabaseAdmin.from('stores').update({ status: 'SUSPENDED' }).eq('id', stores.a);
    try {
      expect(await rows(customer.id)).toContain(stores.a);
      expect((await remove(customer, stores.a)).status).toBe(204);
      expect(await rows(customer.id)).not.toContain(stores.a);
    } finally {
      await supabaseAdmin.from('stores').update({ status: 'ACTIVE' }).eq('id', stores.a);
    }
  });

  it('refuses past the cap with 409 and the limit, even for two adds at once', async () => {
    await supabaseAdmin.from('favourite_stores').delete().eq('user_id', customer.id);
    await setCap(2);
    try {
      await add(customer, stores.a);
      // One place left and two adds sent together: exactly one passes (the profile row lock).
      const both = await Promise.all([add(customer, stores.b), add(customer, stores.c)]);
      expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
      const refused = both.find((r) => r.status === 409);
      expectError(refused!, 409, 'FAVOURITES_LIMIT_REACHED');
      expect(refused!.body.error.details).toEqual({ kind: 'favouritesLimit', max: 2 });
      expect(await rows(customer.id)).toHaveLength(2);
      // A repeat of a kept store at the cap is still 204.
      expect((await add(customer, stores.a)).status).toBe(204);
    } finally {
      await setCap(50);
      await supabaseAdmin.from('favourite_stores').delete().eq('user_id', customer.id);
    }
  });
});

describe('suggestions', () => {
  it('suggests a store after the second collected order in 90 days, until it is kept', async () => {
    const suggested = async () => (await list(customer)).body.suggestedStoreIds;
    await collected(customer, stores.b);
    expect(await suggested()).toEqual([]);
    await collected(customer, stores.b, 10);
    // Old orders and another store's do not count.
    await collected(customer, stores.c, 100);
    await collected(customer, stores.c, 95);
    await collected(customer, stores.a);
    expect(await suggested()).toEqual([stores.b]);
    expect((await list(other)).body.suggestedStoreIds).toEqual([]);
    await add(customer, stores.b);
    expect(await suggested()).toEqual([]);
    await remove(customer, stores.b);
  });

  it('counts from an injected now', async () => {
    const { data } = await supabaseAdmin
      .rpc('favourite_stores_of', {
        p_user_id: customer.id,
        p_now: new Date(Date.now() - 80 * DAY).toISOString(),
      })
      .single()
      .throwOnError();
    // The window reaches back 90 days from p_now: c's orders (95 and 100 days old today) are inside it now.
    expect([...data.suggested_store_ids].sort()).toEqual([stores.b, stores.c].sort());
  });
});

describe('with discovery off', () => {
  it('lists nothing and refuses an add, but still removes', async () => {
    await add(customer, stores.a);
    await supabaseAdmin.from('feature_flags').update({ enabled: false }).eq('key', 'discovery');
    invalidate();
    try {
      expect((await list(customer)).body).toEqual({ storeIds: [], suggestedStoreIds: [] });
      expectError(await add(customer, stores.b), 404, 'NOT_FOUND');
      expect((await remove(customer, stores.a)).status).toBe(204);
    } finally {
      await supabaseAdmin.from('feature_flags').update({ enabled: true }).eq('key', 'discovery');
      invalidate();
    }
  });
});

describe('account deletion', () => {
  it('leaves no favourite behind', async () => {
    const leaving = await createTestUser();
    await add(leaving, stores.a);
    expect(await rows(leaving.id)).toHaveLength(1);
    expect((await api().delete('/api/me').set(auth(leaving)).send()).status).toBe(204);
    expect(await rows(leaving.id)).toEqual([]);
    await supabaseAdmin.auth.admin.deleteUser(leaving.id);
  });
});
