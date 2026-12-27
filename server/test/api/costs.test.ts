// Local only: costs and expenses (P7.2, P7 PR 13). A cost applies from its day on, a branch dish with none of its own
// takes its template's, only a manager or owner sees or writes them, and each change leaves one event and a repeat none.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  deleteTestStores,
  deleteTestUser,
  expectError,
  testAuthMatrix,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  menuItem,
  placeOrder,
  customer1,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();

let manager: TestUser;
beforeAll(async () => {
  manager = await createStoreMember(storeId, 'MANAGER');
});
afterEach(async () => {
  for (const table of ['menu_item_costs', 'modifier_option_costs', 'store_expenses'] as const)
    await supabaseAdmin.from(table).delete().eq('store_id', storeId).throwOnError();
});
afterAll(() => deleteTestUser(manager));

/** A calendar day in the seeded store's timezone, `offset` days from today. */
const day = (offset = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(Date.now() + offset * 24 * 3_600_000),
  );

const costs = (user: TestUser, store = storeId) =>
  api().get(`/api/stores/${store}/costs`).set(auth(user.token));
const putCost = (body: object, user = manager, store = storeId) =>
  api().put(`/api/stores/${store}/costs`).set(auth(user.token)).send(body);
const expenses = (user: TestUser, query = '') =>
  api().get(`/api/stores/${storeId}/expenses${query}`).set(auth(user.token));
const postExpense = (body: object, user = manager) =>
  api().post(`/api/stores/${storeId}/expenses`).set(auth(user.token)).send(body);
const rent = (over: object = {}) => ({
  id: randomUUID(),
  category: 'RENT',
  amountPaise: 300_000,
  incurredOn: day(),
  recurrence: 'MONTHLY',
  ...over,
});

const eventsOf = async (type: string) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('actor, payload')
      .eq('store_id', storeId)
      .eq('type', type)
      .throwOnError()
  ).data;

const lineCost = async (orderItemId: string, date: string) =>
  (
    await supabaseAdmin
      .rpc('order_line_cost', { p_order_item_id: orderItemId, p_date: date })
      .throwOnError()
  ).data;

async function insertItem(store: string, templateItemId?: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .insert({
      store_id: store,
      name: `Cost ${randomUUID().slice(0, 8)}`,
      description: 'A dish for the cost tests',
      price_paise: 1000,
      image_url: 'x',
      template_item_id: templateItemId,
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

testAuthMatrix('GET /api/stores/:storeId/costs', (http) =>
  http.get(`/api/stores/${storeId}/costs`),
);
testAuthMatrix('PUT /api/stores/:storeId/costs', (http) =>
  http.put(`/api/stores/${storeId}/costs`),
);
testAuthMatrix('GET /api/stores/:storeId/expenses', (http) =>
  http.get(`/api/stores/${storeId}/expenses`),
);
testAuthMatrix('POST /api/stores/:storeId/expenses', (http) =>
  http.post(`/api/stores/${storeId}/expenses`),
);

testStoreIsolation(
  'GET /api/stores/:storeId/costs',
  (http, store) => http.get(`/api/stores/${store}/costs`),
  undefined,
  'MANAGER',
);
testStoreIsolation(
  'PUT /api/stores/:storeId/costs',
  (http, store, item) =>
    http
      .put(`/api/stores/${store}/costs`)
      .send({ menuItemId: item, unitCostPaise: 100, effectiveFrom: day() }),
  (store) => insertItem(store),
  'MANAGER',
);
testStoreIsolation(
  'GET /api/stores/:storeId/expenses',
  (http, store) => http.get(`/api/stores/${store}/expenses`),
  undefined,
  'MANAGER',
);
testStoreIsolation(
  'POST /api/stores/:storeId/expenses',
  (http, store) => http.post(`/api/stores/${store}/expenses`).send(rent()),
  undefined,
  'MANAGER',
);
testStoreIsolation(
  'DELETE /api/stores/:storeId/expenses/:expenseId',
  (http, store, expense) => http.delete(`/api/stores/${store}/expenses/${expense}`),
  async (store) => {
    const id = randomUUID();
    await supabaseAdmin
      .from('store_expenses')
      .insert({ id, store_id: store, category: 'RENT', amount_paise: 1, incurred_on: day() })
      .throwOnError();
    return id;
  },
  'MANAGER',
);

describe('who sees costs', () => {
  it('STAFF and a customer get 403 on every route', async () => {
    for (const user of [staff, customer1]) {
      expectError(await costs(user), 403, 'FORBIDDEN');
      expectError(await expenses(user), 403, 'FORBIDDEN');
      expectError(await postExpense(rent(), user), 403, 'FORBIDDEN');
      expectError(
        await putCost(
          { menuItemId: menuItem('Cold Coffee').id, unitCostPaise: 1, effectiveFrom: day() },
          user,
        ),
        403,
        'FORBIDDEN',
      );
    }
  });
});

describe('PUT and GET costs', () => {
  it('applies from its day on: unknown the day before, known that day and after', async () => {
    const coffee = menuItem('Cold Coffee').id;
    const order = await placeOrder(customer1, { items: [{ menuItemId: coffee, quantity: 3 }] });
    const line = (order.body.order as { items: { id: string }[] }).items[0]!.id;
    expect(
      (await putCost({ menuItemId: coffee, unitCostPaise: 1250, effectiveFrom: day(-5) })).status,
    ).toBe(204);
    expect(await lineCost(line, day(-6))).toBeNull();
    expect(await lineCost(line, day(-5))).toBe(3750);
    expect(await lineCost(line, day(-4))).toBe(3750);
    // A later cost takes over from its own day.
    await putCost({ menuItemId: coffee, unitCostPaise: 2000, effectiveFrom: day() });
    expect(await lineCost(line, day(-1))).toBe(3750);
    expect(await lineCost(line, day())).toBe(6000);

    const res = await costs(manager);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    // The Costs tab's "today", also for a brand template, which cannot read its opening hours.
    expect(res.body.timezone).toBe('Asia/Kolkata');
    const items = res.body.items as { menuItemId: string; cost: unknown }[];
    expect(items.find((i) => i.menuItemId === coffee)?.cost).toEqual({
      unitCostPaise: 2000,
      effectiveFrom: day(),
      source: 'OWN',
    });
    expect(items.find((i) => i.menuItemId === menuItem('Veg Sandwich').id)?.cost).toBeNull();
  });

  it('adds each chosen option at its cost, per unit', async () => {
    const coffee = menuItem('Cold Coffee').id;
    const order = await placeOrder(customer1, { items: [{ menuItemId: coffee, quantity: 2 }] });
    const line = (order.body.order as { items: { id: string }[] }).items[0]!.id;
    const { data: group } = await supabaseAdmin
      .from('modifier_groups')
      .insert({ store_id: storeId, name: 'Extras' })
      .select('id')
      .single()
      .throwOnError();
    const { data: option } = await supabaseAdmin
      .from('modifier_options')
      .insert({ group_id: group.id, name: 'Extra cheese' })
      .select('id')
      .single()
      .throwOnError();
    await supabaseAdmin
      .from('order_item_modifiers')
      .insert({
        order_item_id: line,
        modifier_option_id: option.id,
        group_name: 'Extras',
        option_name: 'Extra cheese',
        price_delta_paise: 0,
      })
      .throwOnError();
    await putCost({ menuItemId: coffee, unitCostPaise: 1000, effectiveFrom: day() });
    // An option with no cost adds nothing.
    expect(await lineCost(line, day())).toBe(2000);
    expect(
      (await putCost({ optionId: option.id, unitCostPaise: 800, effectiveFrom: day() })).status,
    ).toBe(204);
    expect(await lineCost(line, day())).toBe(3600);
    await supabaseAdmin.from('modifier_groups').delete().eq('id', group.id).throwOnError();
  });

  it('a repeat writes nothing; a change leaves one event and one audit row naming the manager', async () => {
    const body = {
      menuItemId: menuItem('Cold Coffee').id,
      unitCostPaise: 700,
      effectiveFrom: day(),
    };
    const before = (await eventsOf('item_cost.set')).length;
    await putCost(body);
    await putCost(body);
    const events = await eventsOf('item_cost.set');
    expect(events).toHaveLength(before + 1);
    const { data: row } = await supabaseAdmin
      .from('menu_item_costs')
      .select('id')
      .eq('menu_item_id', body.menuItemId)
      .single()
      .throwOnError();
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('action, actor_id, actor_role')
      .eq('entity_id', row.id)
      .throwOnError();
    expect(audit).toEqual([
      { action: 'item_cost.set', actor_id: manager.id, actor_role: 'MANAGER' },
    ]);
  });

  it('refuses a day in the future, both ids, neither and a fraction of a paisa', async () => {
    const menuItemId = menuItem('Cold Coffee').id;
    const base = { unitCostPaise: 100, effectiveFrom: day() };
    for (const body of [
      { ...base, menuItemId, effectiveFrom: day(2) },
      { ...base, menuItemId, optionId: randomUUID() },
      base,
      { ...base, menuItemId, unitCostPaise: 1.5 },
      { ...base, menuItemId, unitCostPaise: -1 },
    ])
      expectError(await putCost(body), 400, 'VALIDATION_ERROR');
    expectError(await putCost({ ...base, optionId: randomUUID() }), 404, 'NOT_FOUND');
  });
});

describe("a branch dish with no cost takes its template's", () => {
  const brandIds: string[] = [];
  const storeIds: string[] = [];
  afterAll(() => deleteTestStores(storeIds, brandIds, []));

  it('until it has one of its own', async () => {
    const tag = randomUUID().slice(0, 8);
    const { data: brand } = await supabaseAdmin
      .from('brands')
      .insert({ name: 'Costed', slug: `costed-${tag}`, status: 'ACTIVE' })
      .select('id')
      .single()
      .throwOnError();
    brandIds.push(brand.id);
    for (const isTemplate of [true, false]) {
      const { data } = await supabaseAdmin
        .from('stores')
        .insert({
          name: 'Costed store',
          slug: `costed-${isTemplate ? 't' : 'b'}-${tag}`,
          brand_id: brand.id,
          is_template: isTemplate,
          status: isTemplate ? 'DRAFT' : 'ACTIVE',
          tagline: 'Test',
          description: 'For the cost tests',
        })
        .select('id')
        .single()
        .throwOnError();
      storeIds.push(data.id);
    }
    const [template, branch] = storeIds as [string, string];
    const templateItem = await insertItem(template);
    const item = await insertItem(branch, templateItem);
    const set = (store: string, menuItemId: string, unitCostPaise: number) =>
      supabaseAdmin
        .rpc('set_item_cost', {
          p_store_id: store,
          p_menu_item_id: menuItemId,
          p_unit_cost_paise: unitCostPaise,
          p_effective_from: day(-1),
        })
        .throwOnError();
    const inEffect = async () =>
      (
        await supabaseAdmin
          .rpc('item_cost_on', { p_menu_item_id: item, p_date: day() })
          .throwOnError()
      ).data;

    await set(template, templateItem, 400);
    expect(await inEffect()).toEqual([
      { unit_cost_paise: 400, effective_from: day(-1), from_template: true },
    ]);
    await set(branch, item, 650);
    expect(await inEffect()).toEqual([
      { unit_cost_paise: 650, effective_from: day(-1), from_template: false },
    ]);
  });
});

describe('expenses', () => {
  it('records once per id, lists newest first and removes softly', async () => {
    const older = rent({ incurredOn: day(-40), recurrence: 'ONE_TIME', note: 'Gas' });
    const newer = rent();
    expect((await postExpense(older)).status).toBe(201);
    expect((await postExpense(newer)).status).toBe(201);
    expect((await postExpense(newer)).status).toBe(200);

    const list = await expenses(manager);
    expect((list.body.expenses as { id: string }[]).map((e) => e.id)).toEqual([newer.id, older.id]);
    expect(list.body.expenses[1]).toMatchObject({
      category: 'RENT',
      amountPaise: 300_000,
      incurredOn: day(-40),
      recurrence: 'ONE_TIME',
      note: 'Gas',
    });
    const ranged = await expenses(manager, `?from=${day(-1)}&to=${day()}`);
    expect((ranged.body.expenses as { id: string }[]).map((e) => e.id)).toEqual([newer.id]);

    const remove = () =>
      api().delete(`/api/stores/${storeId}/expenses/${older.id}`).set(auth(manager.token));
    const before = (await eventsOf('expense.deleted')).length;
    expect((await remove()).status).toBe(204);
    expect((await remove()).status).toBe(204);
    expect(await eventsOf('expense.deleted')).toHaveLength(before + 1);
    expect((await expenses(manager)).body.expenses).toHaveLength(1);
    const { data: kept } = await supabaseAdmin
      .from('store_expenses')
      .select('deleted_at')
      .eq('id', older.id)
      .single()
      .throwOnError();
    expect(kept.deleted_at).not.toBeNull();
  });

  it('refuses a future day, nothing to spend, an unknown category and an unknown expense', async () => {
    for (const over of [{ incurredOn: day(2) }, { amountPaise: 0 }, { category: 'SNACKS' }])
      expectError(await postExpense(rent(over)), 400, 'VALIDATION_ERROR');
    expectError(
      await api()
        .delete(`/api/stores/${storeId}/expenses/${randomUUID()}`)
        .set(auth(manager.token)),
      404,
      'NOT_FOUND',
    );
  });
});
