import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import {
  createTestUser,
  deleteTestUser,
  testAuthMatrix,
  expectError,
  type TestUser,
  deleteOrders,
} from '../setup/helpers';
import { api } from '../setup/api';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  orderBody,
  moveStatus,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';
import { paidOrderRequest } from '../setup/payments';

useOrdersFixture();

const NO_STACK_TRACE = /\bat .*\.(ts|js)|stack|PGRST|SQLSTATE|select |insert |update /i;

// ---------------------------------------------------------------------------
// 1. Auth matrix
// ---------------------------------------------------------------------------

testAuthMatrix('POST /api/checkout', (http) => http.post('/api/checkout').send(orderBody()));
testAuthMatrix('GET /api/orders', (http) => http.get('/api/orders'));
testAuthMatrix('GET /api/orders/:id', (http) => http.get(`/api/orders/${randomUUID()}`));
testAuthMatrix('POST /api/stores/:storeId/orders/:id/start', (http) =>
  http.post(`/api/stores/${storeId}/orders/${randomUUID()}/start`),
);

// ---------------------------------------------------------------------------
// 3. Validation
// ---------------------------------------------------------------------------

describe('validation', () => {
  describe('items count', () => {
    it('0 items -> 400 VALIDATION_ERROR', async () => {
      const res = await placeOrder(customer1, { items: [] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('31 items -> 400 VALIDATION_ERROR naming the site setting (max_lines_per_order, default 30)', async () => {
      const fake = Array.from({ length: 31 }, () => ({ menuItemId: randomUUID(), quantity: 1 }));
      const res = await placeOrder(customer1, { items: fake });
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual({
        code: 'VALIDATION_ERROR',
        message: 'An order can have at most 30 items.',
      });
    });

    it('counts lines as sent, before duplicates merge', async () => {
      const id = randomUUID();
      const same = Array.from({ length: 31 }, () => ({ menuItemId: id, quantity: 1 }));
      const res = await placeOrder(customer1, { items: same });
      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe('An order can have at most 30 items.');
    });

    it('a lowered limit applies to the next order', async () => {
      await supabaseAdmin
        .from('site_settings')
        .update({ max_lines_per_order: 2 })
        .eq('id', true)
        .throwOnError();
      invalidate('site_settings');
      try {
        const fake = Array.from({ length: 3 }, () => ({ menuItemId: randomUUID(), quantity: 1 }));
        const res = await placeOrder(customer1, { items: fake });
        expect(res.status).toBe(400);
        expect(res.body.error.message).toBe('An order can have at most 2 items.');
      } finally {
        await supabaseAdmin
          .from('site_settings')
          .update({ max_lines_per_order: 30 })
          .eq('id', true)
          .throwOnError();
        invalidate('site_settings');
      }
    });

    it('101 items -> 400 from the schema hard cap, before the service runs', async () => {
      const fake = Array.from({ length: 101 }, () => ({ menuItemId: randomUUID(), quantity: 1 }));
      const res = await placeOrder(customer1, { items: fake });
      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe('An order can have at most 100 items.');
    });

    it('30 items passes the count check (fails downstream as ITEM_NOT_FOUND for unknown ids)', async () => {
      const fake = Array.from({ length: 30 }, () => ({ menuItemId: randomUUID(), quantity: 1 }));
      const res = await placeOrder(customer1, { items: fake });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ITEM_NOT_FOUND');
    });
  });

  describe('quantity', () => {
    it.each([
      ['0', 0],
      ['1.5 (not an integer)', 1.5],
      ['"2" (string, not a number)', '2'],
    ])('%s -> 400 VALIDATION_ERROR', async (_label, quantity) => {
      const res = await placeOrder(customer1, {
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity }],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  it('the same menuItemId twice (10 + 11) merges into 21 and is refused over the 20 cap', async () => {
    const id = menuItem('Cold Coffee').id;
    const res = await placeOrder(customer1, {
      items: [
        { menuItemId: id, quantity: 10 },
        { menuItemId: id, quantity: 11 },
      ],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toContain('Cold Coffee');
    expect(res.body.error.message).toContain('10');
  });

  describe('per-item cap boundary (the default, 10)', () => {
    it('a single line at exactly 10 passes', async () => {
      const res = await placeOrder(customer1, {
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 10 }],
      });
      expect(res.status).toBe(201);
    });

    it('upper-case ids are the same item and store (ids are case-insensitive UUIDs)', async () => {
      const res = await placeOrder(customer1, {
        storeId: storeId.toUpperCase(),
        items: [{ menuItemId: menuItem('Cold Coffee').id.toUpperCase(), quantity: 1 }],
      });
      expect(res.status).toBe(201);
      expect(res.body.order.store.id).toBe(storeId);
    });

    it('a single line at 11 is refused', async () => {
      const res = await placeOrder(customer1, {
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 11 }],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.message).toContain('Cold Coffee');
      expect(res.body.error.message).toContain('10');
    });

    it('duplicate lines of 5 and 6 merge to 11 and are refused', async () => {
      const id = menuItem('Cold Coffee').id;
      const res = await placeOrder(customer1, {
        items: [
          { menuItemId: id, quantity: 5 },
          { menuItemId: id, quantity: 6 },
        ],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('note bounds', () => {
    it('200 chars passes', async () => {
      const res = await placeOrder(customer1, { note: 'a'.repeat(200) });
      expect(res.status).toBe(201);
    });

    it('201 chars is rejected', async () => {
      const res = await placeOrder(customer1, { note: 'a'.repeat(201) });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('customerName bounds', () => {
    it('60 chars passes', async () => {
      const res = await placeOrder(customer1, { customerName: 'a'.repeat(60) });
      expect(res.status).toBe(201);
    });

    it('61 chars is rejected', async () => {
      const res = await placeOrder(customer1, { customerName: 'a'.repeat(61) });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  it('a NUL byte in note is stripped, not rejected', async () => {
    const res = await placeOrder(customer1, { note: 'Extra\u0000 napkins' });
    expect(res.status).toBe(201);
    expect(res.body.order.note).toBe('Extra napkins');
  });

  it('wrong types are rejected outright: items as a string, quantity: null', async () => {
    const res1 = await placeOrder(customer1, {
      items: 'x' as unknown as Record<string, unknown>[],
    });
    expect(res1.status).toBe(400);
    expect(res1.body.error.code).toBe('VALIDATION_ERROR');

    const res2 = await placeOrder(customer1, {
      items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: null }],
    });
    expect(res2.status).toBe(400);
    expect(res2.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('an empty body -> 400 VALIDATION_ERROR', async () => {
    const res = await paidOrderRequest().set(auth(customer1.token)).send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('malformed JSON -> 400 VALIDATION_ERROR', async () => {
    const res = await api()
      .post('/api/checkout')
      .set(auth(customer1.token))
      .set('Content-Type', 'application/json')
      .send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('the retired status PATCH is gone (P6 PR 5): 404, and the order does not move', async () => {
    const placed = await placeOrder(customer1);
    const id = placed.body.order.id as string;
    const res = await api()
      .patch(`/api/stores/${storeId}/orders/${id}/status`)
      .set(auth(staff.token))
      .send({ status: 'PREPARING' });
    // The catch-all's 404: no route answers this path any more.
    expect(res.body.error.message).toMatch(/^No route matches PATCH /);
    const after = await api().get(`/api/orders/${id}`).set(auth(customer1.token));
    expect(after.body.order.status).toBe('PLACED');
  });

  it('status outside the enum is rejected on ?status=', async () => {
    const res = await api().get('/api/orders?status=BOGUS').set(auth(customer1.token));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('extra fields (price, unitPrice, total) are stripped, not rejected, and change nothing', async () => {
    const coffee = menuItem('Cold Coffee');
    const espresso = menuItem('Espresso');
    const res = await placeOrder(customer1, {
      items: [
        { menuItemId: coffee.id, quantity: 2, price: 1, unitPrice: 1, total: 999_999 },
        { menuItemId: espresso.id, quantity: 3 },
      ],
      price: 1,
      unitPrice: 1,
      total: 999_999,
    });
    expect(res.status).toBe(201);
    expect(res.body.order.total).toBe(coffee.price * 2 + espresso.price * 3);
  });
});

// ---------------------------------------------------------------------------
// 4. Not found
// ---------------------------------------------------------------------------

describe('GET /api/orders history', () => {
  // Fresh accounts: the shared customers have placed many orders by now, past the history limit.
  let alice: TestUser;
  let bob: TestUser;
  beforeAll(async () => {
    [alice, bob] = await Promise.all([createTestUser(), createTestUser()]);
  });
  afterAll(async () => {
    // Orders reference profiles without ON DELETE CASCADE (see test/setup/orders.ts).
    await deleteOrders('user_id', [alice.id, bob.id]);
    await Promise.all([deleteTestUser(alice), deleteTestUser(bob)]);
  });

  const history = async (user: TestUser) =>
    ((await api().get('/api/orders').set(auth(user.token))).body.orders as { id: string }[]).map(
      (order) => order.id,
    );

  it("lists only the caller's own orders, newest first, and a store member sees no one else's", async () => {
    const placed = async (user: TestUser) => (await placeOrder(user)).body.order.id as string;
    const first = await placed(alice);
    const theirs = await placed(bob);
    const second = await placed(alice);
    const third = await placed(alice);
    const staffOwn = await placed(staff);

    expect(await history(alice)).toEqual([third, second, first]);
    expect(await history(bob)).toEqual([theirs]);
    // The staff member may read this store's board, yet GET /api/orders stays their own history.
    const board = await api().get(`/api/stores/${storeId}/orders`).set(auth(staff.token));
    expect((board.body.orders as { id: string }[]).map((order) => order.id)).toContain(first);
    const own = await history(staff);
    expect(own).toContain(staffOwn);
    expect(own).not.toContain(first);
    expect(own).not.toContain(theirs);
  });
});

describe('not found', () => {
  it('a random uuid on GET /orders/:id -> 404 NOT_FOUND', async () => {
    const res = await api().get(`/api/orders/${randomUUID()}`).set(auth(customer1.token));
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('"not-a-uuid" on GET /orders/:id -> 404 NOT_FOUND', async () => {
    const res = await api().get('/api/orders/not-a-uuid').set(auth(customer1.token));
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it("another customer's order is 404, never 403 (ids do not leak)", async () => {
    const placed = await placeOrder(customer1);
    const res = await api().get(`/api/orders/${placed.body.order.id}`).set(auth(customer2.token));
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('a staff command on a missing id -> 404 NOT_FOUND', async () => {
    const res = await moveStatus(randomUUID(), 'PREPARING');
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it("another store's item -> 400 ITEM_NOT_FOUND, and that store's stock is untouched", async () => {
    const { data: foreign } = await supabaseAdmin
      .from('menu_items')
      .select('id, stock_quantity')
      .neq('store_id', storeId)
      .order('id')
      .limit(1)
      .single()
      .throwOnError();
    // A real stock count, so a decrement would show (the seed leaves the other stores' items uncounted).
    await supabaseAdmin
      .from('menu_items')
      .update({ stock_quantity: 5 })
      .eq('id', foreign.id)
      .throwOnError();
    try {
      const res = await placeOrder(customer1, { items: [{ menuItemId: foreign.id, quantity: 1 }] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ITEM_NOT_FOUND');
      const { data: after } = await supabaseAdmin
        .from('menu_items')
        .select('stock_quantity')
        .eq('id', foreign.id)
        .single()
        .throwOnError();
      expect(after.stock_quantity).toBe(5);
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ stock_quantity: foreign.stock_quantity })
        .eq('id', foreign.id)
        .throwOnError();
    }
  });

  it('/api/orders/%E0 -> 400 BAD_REQUEST (bad percent-encoding)', async () => {
    const res = await api().get('/api/orders/%E0').set(auth(customer1.token));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});

// ---------------------------------------------------------------------------
// 5. Business rules
// ---------------------------------------------------------------------------

describe('business rules', () => {
  it('INSUFFICIENT_STOCK names the item; details equals { menuItemId, name, available }', async () => {
    const item = menuItem('Cheese Toast');
    await supabaseAdmin
      .from('menu_items')
      .update({ stock_quantity: 1 })
      .eq('id', item.id)
      .throwOnError();
    try {
      const res = await placeOrder(customer1, {
        items: [{ menuItemId: item.id, quantity: 2 }],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect(res.body.error.message).toContain('Cheese Toast');
      expect(res.body.error.details).toEqual({
        menuItemId: item.id,
        name: 'Cheese Toast',
        available: 1,
      });
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ stock_quantity: 1 })
        .eq('id', item.id)
        .throwOnError();
    }
  });

  it('ITEM_UNAVAILABLE when the item is switched off', async () => {
    const item = menuItem('Berry Smoothie');
    await supabaseAdmin
      .from('menu_items')
      .update({ is_available: false })
      .eq('id', item.id)
      .throwOnError();
    try {
      const res = await placeOrder(customer1, { items: [{ menuItemId: item.id, quantity: 1 }] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ITEM_UNAVAILABLE');
      expect(res.body.error.details).toEqual({
        menuItemId: item.id,
        name: 'Berry Smoothie',
        available: 0,
      });
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ is_available: false })
        .eq('id', item.id)
        .throwOnError();
    }
  });

  it('STORE_CLOSED when the store is closed', async () => {
    await supabaseAdmin.from('stores').update({ is_open: false }).eq('id', storeId).throwOnError();
    try {
      const res = await placeOrder(customer1);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('STORE_CLOSED');
    } finally {
      await supabaseAdmin.from('stores').update({ is_open: true }).eq('id', storeId).throwOnError();
    }
  });

  it('the order total is the sum of database price × quantity', async () => {
    const coffee = menuItem('Cold Coffee');
    const cappuccino = menuItem('Cappuccino');
    const res = await placeOrder(customer1, {
      items: [
        { menuItemId: coffee.id, quantity: 2 },
        { menuItemId: cappuccino.id, quantity: 1 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.order.total).toBe(coffee.price * 2 + cappuccino.price * 1);
  });
});

// ---------------------------------------------------------------------------
// 7. Envelope and DTO keys
// ---------------------------------------------------------------------------

describe('envelope and DTO keys', () => {
  it('a success body carries exactly the OrderDto keys, and each item exactly the OrderItemDto keys', async () => {
    const res = await placeOrder(customer1);
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.order).sort()).toEqual(
      [
        'id',
        'orderNumber',
        'status',
        'paymentStatus',
        'total',
        'customerName',
        'hasPhone',
        'note',
        'estimatedReadyAt',
        'createdAt',
        'updatedAt',
        'store',
        'items',
        'holdExpiresAt',
        'acceptanceDeadline',
        'statusReason',
        'promisedReadyAt',
        'slaBreachedAt',
        'readyAt',
        'pickupDeadline',
        'payment',
        'refunds',
        'pickup',
      ].sort(),
    );
    for (const item of res.body.order.items as Record<string, unknown>[]) {
      expect(Object.keys(item).sort()).toEqual(
        [
          'id',
          'menuItemId',
          'name',
          'unitPrice',
          'quantity',
          'lineTotal',
          'imageUrl',
          'baseUnitPrice',
          'modifiers',
        ].sort(),
      );
    }
  });

  it('every error body matches { error: { code, message, details? } }, details in a documented shape only', async () => {
    // A validation error names its field and nothing else.
    const validationRes = await placeOrder(customer1, { items: [] });
    expect(validationRes.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: expect.any(String), details: { field: 'items' } },
    });
    // A service-level rule with no single field carries no details.
    const tooMany = await placeOrder(customer1, {
      items: Array.from({ length: 31 }, () => ({ menuItemId: randomUUID(), quantity: 1 })),
    });
    expect(tooMany.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: expect.any(String) },
    });

    const item = menuItem('Cheese Toast');
    await supabaseAdmin
      .from('menu_items')
      .update({ stock_quantity: 0 })
      .eq('id', item.id)
      .throwOnError();
    try {
      const stockRes = await placeOrder(customer1, {
        items: [{ menuItemId: item.id, quantity: 1 }],
      });
      expect(stockRes.body).toEqual({
        error: {
          code: expect.any(String),
          message: expect.any(String),
          details: { menuItemId: item.id, name: 'Cheese Toast', available: 0 },
        },
      });
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ stock_quantity: 1 })
        .eq('id', item.id)
        .throwOnError();
    }
  });

  it('never leaks a stack trace or SQL text in a success or an error body', async () => {
    const success = await placeOrder(customer1);
    expect(JSON.stringify(success.body)).not.toMatch(NO_STACK_TRACE);
    const failure = await placeOrder(customer1, { items: [] });
    expect(JSON.stringify(failure.body)).not.toMatch(NO_STACK_TRACE);
  });
});

describe('field details on a validation error', () => {
  it('names the request field at fault, so the form can show the message on it', async () => {
    const phone = await placeOrder(customer1, { customerPhone: '12' });
    expect(phone.status).toBe(400);
    expect(phone.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { field: 'customerPhone' },
    });
    const note = await placeOrder(customer1, { note: 'x'.repeat(201) });
    expect(note.body.error.details).toEqual({ field: 'note' });
    // A nested issue is named by its top-level field.
    const qty = await placeOrder(customer1, { items: [{ menuItemId: 'x', quantity: 0 }] });
    expect(qty.body.error.details).toEqual({ field: 'items' });
  });
});

describe('POST /api/orders after the multi-store contract', () => {
  it('no storeId -> 400 VALIDATION_ERROR naming the field (there is no default store any more)', async () => {
    const res = await placeOrder(customer1, { storeId: undefined });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ field: 'storeId' });
  });
});
