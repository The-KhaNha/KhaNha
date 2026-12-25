// Local only: the menu's bulk create (CSV import). Who may call it, all-or-nothing, the cap, the audit row and the
// public menu after it.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/schemas/limits';
import { MENU_ITEMS_MAX } from '../../src/services/menu.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  deleteTestStores,
  expectError,
  testAuthMatrix,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
let brandId = '';
let storeId = '';
let manager: TestUser;
let staff: TestUser;
const users: TestUser[] = [];

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const url = (store = storeId) => `/api/stores/${store}/menu-items/import`;
const send = (items: object[], user = manager) => api().post(url()).set(auth(user)).send({ items });
const item = (name: string, extra: object = {}) => ({
  name,
  price: 30,
  category: 'Drinks',
  ...extra,
});
const rows = async () =>
  (
    await supabaseAdmin
      .from('menu_items')
      .select('id, name, category, sort_order, is_popular, stock_quantity, prep_offset_minutes')
      .eq('store_id', storeId)
      .is('archived_at', null)
      .order('sort_order')
      .limit(MENU_ITEMS_MAX)
      .throwOnError()
  ).data;
const publicNames = async () => {
  const res = await api().get(`/api/stores/${storeId}/menu`);
  return res.body.categories.flatMap((c: { items: { name: string }[] }) =>
    c.items.map((i) => i.name),
  ) as string[];
};

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Menu import', slug: `menu-import-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  const { data: store } = await supabaseAdmin
    .from('stores')
    .insert({
      name: 'Menu import',
      slug: `menu-import-${tag}`,
      brand_id: brandId,
      status: 'ACTIVE',
      is_open: true,
      tagline: 'Test',
      description: 'A store for menu-import.test.ts',
    })
    .select('id')
    .single()
    .throwOnError();
  storeId = store.id;
  manager = await createStoreMember(storeId, 'MANAGER');
  staff = await createStoreMember(storeId, 'STAFF');
  users.push(manager, staff);
}, 60_000);

afterAll(async () => {
  await supabaseAdmin.from('menu_items').delete().eq('store_id', storeId);
  await deleteTestStores([storeId], [brandId], users);
});

testAuthMatrix('POST /api/stores/:storeId/menu-items/import', (http) =>
  http.post(url()).send({ items: [item('Tea')] }),
);
testStoreIsolation(
  'POST /api/stores/:storeId/menu-items/import',
  (http, store) => http.post(url(store)).send({ items: [item('Tea')] }),
  undefined,
  'MANAGER',
);

describe('POST /api/stores/:storeId/menu-items/import', () => {
  it('creates every item in order, at once on the public menu, each audited to the caller', async () => {
    // Primes the menu cache: without the invalidation the new items would not show.
    expect(await publicNames()).toEqual([]);
    const res = await send([
      item('Chai', { isPopular: true, stockQuantity: 5, prepOffsetMinutes: 3 }),
      item('Puff', { category: 'Snacks' }),
      item('Lassi'),
    ]);
    expect(res.status).toBe(201);
    expect(res.body.items.map((i: { name: string }) => i.name)).toEqual(['Chai', 'Puff', 'Lassi']);
    expect(await publicNames()).toEqual(['Chai', 'Lassi', 'Puff']);
    // What a row leaves out takes the column's default beside one that sends it.
    expect((await rows()).find((r) => r.name === 'Puff')).toMatchObject({
      is_popular: false,
      stock_quantity: null,
      prep_offset_minutes: 0,
    });
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id, request_id')
      .eq('action', 'menu_item.changed')
      .in(
        'entity_id',
        res.body.items.map((i: { id: string }) => i.id),
      )
      .throwOnError();
    expect(audit).toHaveLength(3);
    for (const row of audit) {
      expect(row).toEqual({ actor_id: manager.id, request_id: res.headers['x-request-id'] });
    }
  });

  it('refuses staff (403)', async () => {
    expectError(await send([item('Tea')], staff), 403, 'FORBIDDEN');
  });

  it('refuses more than a batch, and an empty one', async () => {
    const many = Array.from({ length: LIMITS.menuItem.importMax + 1 }, (_, i) => item(`Tea ${i}`));
    expectError(await send(many), 400, 'VALIDATION_ERROR');
    expectError(await send([]), 400, 'VALIDATION_ERROR');
  });

  it('one bad item is 400 with its index, and nothing is created', async () => {
    const before = (await rows()).length;
    const res = await send([item('Good'), item('Bad', { price: 0 })]);
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({
      kind: 'rows',
      field: 'items',
      rows: [{ index: 1, message: expect.any(String) }],
    });
    expect((await rows()).length).toBe(before);
  });

  it('a batch that would pass the cap is 409 MENU_FULL, and nothing is created', async () => {
    const before = (await rows()).length;
    await supabaseAdmin
      .from('menu_items')
      .insert(
        Array.from({ length: MENU_ITEMS_MAX - 1 - before }, (_, i) => ({
          store_id: storeId,
          name: `Filler ${i}`,
          description: '',
          category: 'Filler',
          price_paise: 1000,
        })),
      )
      .throwOnError();
    const res = await send([item('One'), item('Two')]);
    expectError(res, 409, 'MENU_FULL');
    expect((await rows()).length).toBe(MENU_ITEMS_MAX - 1);
  });
});
