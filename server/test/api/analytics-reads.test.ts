// Local only: the analytics read API (P7.1, P7 PR 07). Paid orders are inserted directly at chosen times and the rollups
// rebuilt with rebuild_store_day, as analytics.test.ts does; one order is settled through the real ledger functions
// for the payouts. The rules with no database (months, zeros, the CSV escaper) are test/unit/analytics.safe.test.ts.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TablesInsert } from '../../src/types/database';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createBrandOwner,
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  localExec,
  localSql,
  testAuthMatrix,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
const brand = { a: '', b: '' };
const store = { a1: '', a2: '', b1: '', draft: '' };
const slugA1 = `reads-a1-${tag}`;
const dish = { formula: '', plain: '', unsold: '' };
const users = {} as Record<
  'owner' | 'ownerB' | 'manager' | 'staff' | 'managerB' | 'admin' | 'customer',
  TestUser
>;

// The customer's details, which no answer may carry.
const CUSTOMER_NAME = `Priya ${tag}`;
const CUSTOMER_PHONE = '+919812345670';
const FORMULA_DISH = '=SUM(A1),"x"';

/** A wall-clock time in the stores' zone (Asia/Kolkata). */
const ist = (day: string, time = '12:00') => `${day}T${time}:00+05:30`;
const RANGE = { from: '2025-12-01', to: '2025-12-31' };
const q = (query: Record<string, string>) => `?${new URLSearchParams(query)}`;

async function addStore(brandId: string, slug: string, status: 'ACTIVE' | 'DRAFT' = 'ACTIVE') {
  const { data } = await supabaseAdmin
    .from('stores')
    .insert({
      name: `Reads ${slug}`,
      slug,
      brand_id: brandId,
      status,
      tagline: 'Test',
      description: 'analytics-reads.test.ts',
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

async function addDish(storeId: string, name: string) {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .insert({
      store_id: storeId,
      name,
      description: 'Test',
      category: 'Test',
      image_url: '/images/x.jpg',
      price_paise: 1000,
    })
    .select('id')
    .single()
    .throwOnError();
  return data.id;
}

/** A paid, collected order of `quantity` of one dish at ₹10 each, with the customer's name and phone on it. */
async function addOrder(
  storeId: string,
  menuItemId: string,
  paidAt: string,
  quantity = 2,
  extra: Partial<TablesInsert<'orders'>> = {},
) {
  const total = quantity * 1000;
  const { data: order } = await supabaseAdmin
    .from('orders')
    .insert({
      user_id: users.customer.id,
      store_id: storeId,
      store_name: 'Reads',
      customer_name: CUSTOMER_NAME,
      customer_phone: CUSTOMER_PHONE,
      total_paise: total,
      estimated_ready_at: paidAt,
      created_at: paidAt,
      paid_at: paidAt,
      payment_status: 'PAID',
      status: 'COLLECTED',
      commission_bps: 500,
      ...extra,
    })
    .select('id')
    .single()
    .throwOnError();
  await supabaseAdmin
    .from('order_items')
    .insert({
      order_id: order.id,
      line_number: 1,
      menu_item_id: menuItemId,
      name: 'Dish',
      category: 'Test',
      quantity,
      reserved_quantity: 0,
      unit_price_paise: 1000,
      base_unit_price_paise: 1000,
      line_total_paise: total,
    })
    .throwOnError();
  return order.id;
}

const rebuild = (storeId: string, day: string) =>
  supabaseAdmin.rpc('rebuild_store_day', { p_store_id: storeId, p_date: day }).throwOnError();

const as = (who: TestUser, path: string) =>
  api().get(path).set('Authorization', `Bearer ${who.token}`);
const storePath = (storeId: string, route: string, query: Record<string, string> = RANGE) =>
  `/api/stores/${storeId}/analytics/${route}${q(query)}`;

/** No answer carries who ordered: their name, phone or account id. */
function expectNoCustomer(body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  expect(text).not.toContain(CUSTOMER_NAME);
  expect(text).not.toContain(CUSTOMER_PHONE);
  expect(text).not.toContain(users.customer.id);
}

/** Today's business day in the stores' zone (04:00 rollover), when a settlement is posted. */
let today = '';

beforeAll(async () => {
  const { data: brands } = await supabaseAdmin
    .from('brands')
    .insert(
      ['a', 'b'].map((key) => ({
        name: `Reads ${key}`,
        slug: `reads-${key}-${tag}`,
        status: 'ACTIVE' as const,
      })),
    )
    .select('id, slug')
    .throwOnError();
  brand.a = brands.find((b) => b.slug === `reads-a-${tag}`)?.id ?? '';
  brand.b = brands.find((b) => b.slug === `reads-b-${tag}`)?.id ?? '';
  store.a1 = await addStore(brand.a, slugA1);
  store.a2 = await addStore(brand.a, `reads-a2-${tag}`);
  store.draft = await addStore(brand.a, `reads-draft-${tag}`, 'DRAFT');
  store.b1 = await addStore(brand.b, `reads-b1-${tag}`);
  [
    users.owner,
    users.ownerB,
    users.manager,
    users.staff,
    users.managerB,
    users.admin,
    users.customer,
  ] = await Promise.all([
    createBrandOwner(brand.a),
    createBrandOwner(brand.b),
    createStoreMember(store.a1, 'MANAGER'),
    createStoreMember(store.a1, 'STAFF'),
    createStoreMember(store.b1, 'MANAGER'),
    createTestUser('ADMIN'),
    createTestUser(),
  ]);
  dish.formula = await addDish(store.a1, FORMULA_DISH);
  dish.plain = await addDish(store.a1, 'Plain dosa');
  dish.unsold = await addDish(store.a1, 'Unsold idli');
  const dishA2 = await addDish(store.a2, 'Branch two dish');
  const dishB1 = await addDish(store.b1, 'Other brand dish');

  // A1: Dec 1 sells 3 of the formula dish and 1 plain; Dec 15 sells 2 plain at 18:30; Jan 2 (outside RANGE) 1 plain.
  await addOrder(store.a1, dish.formula, ist('2025-12-01', '12:00'), 3, {
    accepted_at: ist('2025-12-01', '12:01'),
    ready_at: ist('2025-12-01', '12:11'),
  });
  await addOrder(store.a1, dish.plain, ist('2025-12-01', '12:30'), 1);
  await addOrder(store.a1, dish.plain, ist('2025-12-15', '18:30'), 2);
  await addOrder(store.a1, dish.plain, ist('2026-01-02', '09:00'), 1);
  await addOrder(store.a2, dishA2, ist('2025-12-10'), 5);
  await addOrder(store.b1, dishB1, ist('2025-12-10'), 7);
  for (const [storeId, day] of [
    [store.a1, '2025-12-01'],
    [store.a1, '2025-12-15'],
    [store.a1, '2026-01-02'],
    [store.a2, '2025-12-10'],
    [store.b1, '2025-12-10'],
  ] as const)
    await rebuild(storeId, day);

  // A2's second order handed over and settled through the ledger, as a paid order is: ₹50 held less 5% commission.
  const settled = await addOrder(store.a2, dishA2, ist('2025-12-11'), 5);
  localExec(`insert into public.payments (order_id, provider, gateway_order_id, amount_paise, state)
    values ('${settled}', 'fake', 'reads-${settled}', 5000, 'PAID')`);
  await supabaseAdmin
    .rpc('post_journal', {
      p_kind: 'PAYMENT_CONFIRMED',
      p_order_id: settled,
      p_lines: [
        { account: 'GATEWAY_CLEARING', direction: 'DEBIT', amountPaise: 5000 },
        { account: 'CUSTOMER_FUNDS', direction: 'CREDIT', amountPaise: 5000 },
      ],
      p_idempotency_key: `PAYMENT_CONFIRMED:${settled}`,
    })
    .throwOnError();
  await supabaseAdmin.rpc('post_order_settled', { p_order_id: settled }).throwOnError();
  await rebuild(store.a2, '2025-12-11');
  today =
    localSql<{ today: string }>(
      "select public.business_date(now(), 'Asia/Kolkata')::text as today",
    )[0]?.today ?? '';
}, 90_000);

afterAll(() => deleteTestStores(Object.values(store), Object.values(brand), Object.values(users)));

const STORE_ROUTES = ['summary', 'items', 'hours', 'payouts', 'export.csv'] as const;

describe('who may read a store’s analytics', () => {
  testAuthMatrix('GET /api/stores/:storeId/analytics/summary', (http) =>
    http.get(storePath(store.a1, 'summary')),
  );

  it.each(STORE_ROUTES)('%s: the manager and the owner get through', async (route) => {
    for (const who of [users.manager, users.owner])
      expect((await as(who, storePath(store.a1, route))).status).toBe(200);
  });

  it.each(STORE_ROUTES)('%s: STAFF, an admin and a customer get 403', async (route) => {
    for (const who of [users.staff, users.admin, users.customer])
      expectError(await as(who, storePath(store.a1, route)), 403, 'FORBIDDEN');
  });

  // requireStore: a store the caller has no standing at is 404 unless it is public (ACTIVE), where it is 403 like any
  // other capability the caller lacks (testStoreIsolation below).
  it.each(STORE_ROUTES)(
    "%s: another store's manager and another brand's owner get 404 at a store not public",
    async (route) => {
      for (const who of [users.managerB, users.ownerB])
        expectError(await as(who, storePath(store.draft, route)), 404, 'NOT_FOUND');
    },
  );

  it.each(STORE_ROUTES)('%s: an unknown or malformed store id is 404', async (route) => {
    for (const id of [randomUUID(), 'not-a-uuid'])
      expectError(await as(users.manager, storePath(id, route)), 404, 'NOT_FOUND');
  });
});

for (const route of STORE_ROUTES)
  testStoreIsolation(
    `GET /api/stores/:storeId/analytics/${route}`,
    (http, storeId) => http.get(storePath(storeId, route)),
    undefined,
    'MANAGER',
  );

describe('the range', () => {
  it.each([
    ['the start after the end', { from: '2025-12-02', to: '2025-12-01' }],
    ['401 days', { from: '2025-01-01', to: '2026-02-05' }],
    ['a missing end', { from: '2025-12-01' }],
    ['an impossible date', { from: '2025-02-30', to: '2025-03-01' }],
    ['an unknown key', { ...RANGE, storeId: 'x' }],
  ])('%s is 400 on every route', async (_label, query) => {
    for (const route of STORE_ROUTES)
      expectError(
        await as(users.manager, storePath(store.a1, route, query)),
        400,
        'VALIDATION_ERROR',
      );
    expectError(
      await as(users.owner, `/api/brands/${brand.a}/analytics/summary${q(query)}`),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('takes 400 days', async () => {
    const res = await as(
      users.manager,
      storePath(store.a1, 'summary', { from: '2025-01-01', to: '2026-02-04' }),
    );
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(400);
  });
});

describe('GET …/analytics/summary', () => {
  it('answers every day of the range, a day without orders as zeros, never cached', async () => {
    const res = await as(users.manager, storePath(store.a1, 'summary'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toMatchObject({ ...RANGE, granularity: 'day' });
    expect(res.body.rows).toHaveLength(31);
    expect(res.body.rows[0]).toMatchObject({
      period: '2025-12-01',
      ordersPaid: 2,
      grossSalesPaise: 4000,
      netSalesPaise: 4000,
      commissionPaise: 200,
      avgPrepMinutes: 10,
      uniqueCustomers: 1,
      newCustomers: 1,
    });
    expect(res.body.rows[1]).toMatchObject({
      period: '2025-12-02',
      ordersPaid: 0,
      grossSalesPaise: 0,
      avgPrepMinutes: null,
      rating: null,
    });
    expect(res.body.totals).toMatchObject({
      ordersPaid: 3,
      grossSalesPaise: 6000,
      avgPrepMinutes: null,
      uniqueCustomers: null,
      newCustomers: 1,
    });
    expectNoCustomer(res.body);
  });

  it('sums months from days, only the days in the range', async () => {
    const res = await as(
      users.manager,
      storePath(store.a1, 'summary', {
        from: '2025-12-15',
        to: '2026-01-31',
        granularity: 'month',
      }),
    );
    expect(res.status).toBe(200);
    expect(
      res.body.rows.map((r: { period: string; ordersPaid: number }) => [r.period, r.ordersPaid]),
    ).toEqual([
      ['2025-12', 1],
      ['2026-01', 1],
    ]);
    expect(res.body.totals.ordersPaid).toBe(2);
  });

  it('refuses a granularity it does not know', async () => {
    expectError(
      await as(users.manager, storePath(store.a1, 'summary', { ...RANGE, granularity: 'week' })),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe('GET …/analytics/items', () => {
  it('lists the best sellers by portions, with each dish’s current name', async () => {
    await supabaseAdmin
      .from('menu_items')
      .update({ name: 'Plain dosa (new)' })
      .eq('id', dish.plain)
      .throwOnError();
    const res = await as(users.manager, storePath(store.a1, 'items'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.items).toEqual([
      {
        menuItemId: dish.formula,
        name: FORMULA_DISH,
        qtySold: 3,
        grossSalesPaise: 3000,
        qtyRefunded: 0,
      },
      {
        menuItemId: dish.plain,
        name: 'Plain dosa (new)',
        qtySold: 3,
        grossSalesPaise: 3000,
        qtyRefunded: 0,
      },
    ]);
    expectNoCustomer(res.body);
  });

  it('the bottom list starts with the live dishes that sold nothing', async () => {
    const res = await as(users.manager, storePath(store.a1, 'items', { ...RANGE, sort: 'bottom' }));
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ menuItemId: dish.unsold, qtySold: 0 });
    expect(res.body.items).toHaveLength(3);
  });
});

describe('GET …/analytics/hours', () => {
  it('answers the 24 hours, an hour without orders as zero', async () => {
    const res = await as(users.manager, storePath(store.a1, 'hours'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.hours).toHaveLength(24);
    expect(res.body.hours.map((h: { hour: number }) => h.hour)).toEqual(
      Array.from({ length: 24 }, (_, i) => i),
    );
    expect(res.body.hours[12]).toMatchObject({ hour: 12, orders: 2 });
    expect(res.body.hours[18]).toMatchObject({ hour: 18, orders: 1 });
    expect(res.body.hours[3]).toEqual({ hour: 3, orders: 0, avgPrepMinutes: null });
  });

  it("weights each day's preparation time by the orders it measured, not by all its orders", async () => {
    // Day one: 100 orders at 09:00, one measured at 10 minutes (the rest pre-orders); day two: one at 30 minutes.
    const days = ['2025-01-06', '2025-01-07'];
    await supabaseAdmin
      .from('analytics_store_hourly')
      .insert([
        {
          store_id: store.a1,
          business_date: days[0]!,
          hour: 9,
          orders: 100,
          avg_prep_minutes: 10,
          prep_orders: 1,
        },
        {
          store_id: store.a1,
          business_date: days[1]!,
          hour: 9,
          orders: 1,
          avg_prep_minutes: 30,
          prep_orders: 1,
        },
      ])
      .throwOnError();
    try {
      const res = await as(
        users.manager,
        storePath(store.a1, 'hours', { from: days[0]!, to: days[1]! }),
      );
      expect(res.status).toBe(200);
      expect(res.body.hours[9]).toEqual({ hour: 9, orders: 101, avgPrepMinutes: 20 });
    } finally {
      await supabaseAdmin
        .from('analytics_store_hourly')
        .delete()
        .eq('store_id', store.a1)
        .in('business_date', days)
        .throwOnError();
    }
  });
});

describe('GET …/analytics/payouts', () => {
  it('a store with no payable yet answers zeros', async () => {
    const res = await as(users.manager, storePath(store.a1, 'payouts'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.balancePaise).toBe(0);
    expect(res.body.days).toHaveLength(31);
    expect(
      res.body.days.every(
        (d: { creditedPaise: number; debitedPaise: number }) =>
          d.creditedPaise === 0 && d.debitedPaise === 0,
      ),
    ).toBe(true);
  });

  it("a settled order is credited on the day it settled, and the store's balance holds it", async () => {
    const res = await as(users.owner, storePath(store.a2, 'payouts', { from: today, to: today }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      from: today,
      to: today,
      balancePaise: 4750,
      days: [{ date: today, creditedPaise: 4750, debitedPaise: 0 }],
    });
  });
});

describe('GET …/analytics/export.csv', () => {
  it('streams one line per day with a header, money in rupees, as a file named for the store', async () => {
    const res = await as(users.manager, storePath(store.a1, 'export.csv'));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${slugA1}-2025-12-01-2025-12-31.csv"`,
    );
    expect(res.headers['cache-control']).toBe('private, no-store');
    const lines = res.text.split('\r\n');
    expect(lines).toHaveLength(33);
    expect(lines.at(-1)).toBe('');
    expect(lines[0]).toMatch(/^Date,Orders paid,/);
    expect(lines[1]).toMatch(/^2025-12-01,2,2,0,0,0,40\.00,0\.00,40\.00,2\.00,/);
    expect(lines[2]).toMatch(/^2025-12-02,0,0,0,0,0,0\.00,/);
    expectNoCustomer(res.text);
    // No dish or other free text reaches the file: every cell is a date, a count or an amount.
    expect(res.text).not.toContain('SUM(');
  });
});

describe('GET /api/brands/:brandId/analytics/summary', () => {
  const brandPath = (brandId: string) => `/api/brands/${brandId}/analytics/summary${q(RANGE)}`;

  it("is the owner's: one row per branch of the brand, never another brand's store, and a total that is their sum", async () => {
    const res = await as(users.owner, brandPath(brand.a));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const ids = res.body.branches.map((b: { storeId: string }) => b.storeId);
    expect(ids.sort()).toEqual([store.a1, store.a2, store.draft].sort());
    expect(ids).not.toContain(store.b1);
    const byId = Object.fromEntries(
      res.body.branches.map((b: { storeId: string }) => [b.storeId, b]),
    );
    expect(byId[store.a1]).toMatchObject({ slug: slugA1, ordersPaid: 3, grossSalesPaise: 6000 });
    expect(byId[store.a2]).toMatchObject({ ordersPaid: 2, grossSalesPaise: 10000 });
    expect(byId[store.draft]).toMatchObject({ ordersPaid: 0, grossSalesPaise: 0 });
    for (const key of [
      'ordersPaid',
      'grossSalesPaise',
      'netSalesPaise',
      'commissionPaise',
      'newCustomers',
      'ratingCount',
    ])
      expect(res.body.total[key]).toBe(
        res.body.branches.reduce(
          (sum: number, b: Record<string, number>) => sum + (b[key] ?? 0),
          0,
        ),
      );
    expect(res.body.total).toMatchObject({ avgPrepMinutes: null, uniqueCustomers: null });
    expectNoCustomer(res.body);
  });

  it("is 404 for anyone but the brand's owner, an admin and a branch manager included", async () => {
    for (const who of [users.ownerB, users.manager, users.staff, users.admin, users.customer])
      expectError(await as(who, brandPath(brand.a)), 404, 'NOT_FOUND');
    expectError(await as(users.owner, brandPath(randomUUID())), 404, 'NOT_FOUND');
    expectError(await as(users.owner, brandPath('not-a-uuid')), 404, 'NOT_FOUND');
  });

  it('is 401 without a token', async () => {
    expectError(await api().get(brandPath(brand.a)), 401, 'UNAUTHORIZED');
  });
});
