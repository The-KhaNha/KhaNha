import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { saveFirstPhone, updateMe } from '../../src/services/auth.service';
import { IntegrationError } from '../../src/utils/errors';
import { logger } from '../../src/utils/logger';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError, testAuthMatrix, type TestUser } from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

// P7-B PR 03: a phone number is required to order, the first order saves it to the profile, PATCH /api/me changes it.
useOrdersFixture();

const OLD = '9999999999';

async function phoneOf(user: TestUser): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('phone')
    .eq('id', user.id)
    .single()
    .throwOnError();
  return data.phone;
}

const setPhone = (user: TestUser, phone: string | null) =>
  supabaseAdmin.from('profiles').update({ phone }).eq('id', user.id).throwOnError();

const patchMe = (user: TestUser, body: object) =>
  api().patch('/api/me').set(auth(user.token)).send(body);

const checkout = (user: TestUser, customerPhone: string) =>
  api()
    .post('/api/checkout')
    .set(auth(user.token))
    .send({
      storeId,
      customerPhone,
      items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
      idempotencyKey: randomUUID(),
      policyVersion: 0,
    });

beforeEach(async () => {
  await Promise.all([setPhone(customer1, OLD), setPhone(customer2, OLD)]);
});
afterEach(() => vi.restoreAllMocks());

testAuthMatrix('PATCH /api/me', (http) => http.patch('/api/me').send({ phone: '9123456780' }));

describe('PATCH /api/me', () => {
  it("changes the caller's own number only, stored without separators", async () => {
    const res = await patchMe(customer1, {
      phone: '+91 91234-56780',
      role: 'ADMIN',
      id: customer2.id,
    });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      id: customer1.id,
      phone: '+919123456780',
      role: 'CUSTOMER',
    });
    expect(await phoneOf(customer1)).toBe('+919123456780');
    expect(await phoneOf(customer2)).toBe(OLD);
  });

  it.each([{}, { phone: '' }, { phone: '   ' }, { phone: null }, { phone: '12' }])(
    '%j is 400 on phone and changes nothing',
    async (body) => {
      const res = await patchMe(customer1, body);
      expectError(res, 400, 'VALIDATION_ERROR');
      expect(res.body.error.details).toEqual({ field: 'phone' });
      expect(await phoneOf(customer1)).toBe(OLD);
    },
  );
});

describe('the phone an order is placed with', () => {
  it.each([
    ['POST /api/orders', (phone: string) => placeOrder(customer1, { customerPhone: phone })],
    ['POST /api/checkout', (phone: string) => checkout(customer1, phone)],
  ])('%s saves it to a profile with none, and never over one', async (_route, order) => {
    await setPhone(customer1, null);
    expect((await order('98765 43210')).status).toBe(201);
    expect(await phoneOf(customer1)).toBe('+919876543210');
    expect((await order('9123456780')).status).toBe(201);
    expect(await phoneOf(customer1)).toBe('+919876543210');
  });

  it.each([undefined, '', '  '])(
    'POST /api/orders without one (%j) is 400 on customerPhone',
    async (phone) => {
      const res = await placeOrder(customer1, { customerPhone: phone });
      expectError(res, 400, 'VALIDATION_ERROR');
      expect(res.body.error).toMatchObject({
        message: 'Please enter your phone number.',
        details: { field: 'customerPhone' },
      });
    },
  );

  it('a quote needs none', async () => {
    const res = await api()
      .post('/api/checkout/quote')
      .set(auth(customer1.token))
      .send({ storeId, items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }] });
    expect(res.status).toBe(200);
  });

  it('a save the database refuses is logged without the number, and does not throw', async () => {
    await setPhone(customer1, null);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    // Past the API's own check, so the row's constraint refuses it and its error quotes the row.
    await saveFirstPhone({ id: customer1.id }, '98765x', {
      actor: { type: 'USER', id: customer1.id, role: 'CUSTOMER' },
      requestId: randomUUID(),
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ userId: customer1.id, code: '23514' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('98765x');
  });

  it('a save that outlasts its deadline is logged as unreachable, saves nothing, and does not throw', async () => {
    await setPhone(customer1, null);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    // A deadline already past: the write is aborted before it reaches the database.
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    await saveFirstPhone({ id: customer1.id }, '9876543210', {
      actor: { type: 'USER', id: customer1.id, role: 'CUSTOMER' },
      requestId: randomUUID(),
    });
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ userId: customer1.id, code: 'UNREACHABLE' });
    expect(await phoneOf(customer1)).toBeNull();
  });
});

describe('edge cases of the first save', () => {
  // A reclaim can land after requireAuth read the profile: the write itself checks sessions_revoked_at (review of #368).
  it("a session issued before a reclaim writes no phone, even past requireAuth's check", async () => {
    await setPhone(customer1, null);
    const ctx = {
      actor: { type: 'USER' as const, id: customer1.id, role: 'CUSTOMER' as const },
      requestId: randomUUID(),
    };
    const revokedAt = new Date();
    const before = Math.floor(revokedAt.getTime() / 1000) - 60;
    await supabaseAdmin
      .from('profiles')
      .update({ sessions_revoked_at: revokedAt.toISOString() })
      .eq('id', customer1.id)
      .throwOnError();
    try {
      await saveFirstPhone({ id: customer1.id, issuedAt: before }, '+919876543210', ctx);
      expect(await phoneOf(customer1)).toBeNull();
      await expect(
        updateMe({ id: customer1.id, issuedAt: before }, { phone: '+919876543210' }, ctx),
      ).rejects.toMatchObject({ status: 401 });
      expect(await phoneOf(customer1)).toBeNull();
      // A session issued after the reclaim (the owner's own) writes as before.
      await saveFirstPhone({ id: customer1.id, issuedAt: before + 120 }, '+919876543210', ctx);
      expect(await phoneOf(customer1)).toBe('+919876543210');
    } finally {
      // customer1's token predates this: the rest of the suite needs the account unrevoked.
      await supabaseAdmin
        .from('profiles')
        .update({ sessions_revoked_at: null })
        .eq('id', customer1.id)
        .throwOnError();
    }
  });

  it('a checkout the provider refuses never leaves its number on the profile', async () => {
    await setPhone(customer1, null);
    vi.spyOn(gatewayFor('fake'), 'createOrder').mockRejectedValueOnce(
      new IntegrationError('fake', 'createOrder', true, { cause: new Error('unreachable') }),
    );
    expectError(await checkout(customer1, '9876543210'), 503, 'PAYMENT_UNAVAILABLE');
    expect(await phoneOf(customer1)).toBeNull();
  });

  it('two orders at once with different numbers keep exactly one', async () => {
    await setPhone(customer1, null);
    const res = await Promise.all([
      checkout(customer1, '9876543210'),
      checkout(customer1, '9123456780'),
    ]);
    expect(res.map((r) => r.status)).toEqual([201, 201]);
    expect(['+919876543210', '+919123456780']).toContain(await phoneOf(customer1));
  });

  it('a request refused for reusing a key never leaves its number on the profile', async () => {
    // A race, so several rounds: the loser's number once landed first and the order's own could not replace it.
    for (let round = 0; round < 8; round += 1) {
      await setPhone(customer1, null);
      const idempotencyKey = randomUUID();
      const placed = await Promise.all(
        ['9876543210', '9123456780'].map(async (customerPhone) => ({
          customerPhone,
          status: (await placeOrder(customer1, { customerPhone, idempotencyKey })).status,
        })),
      );
      expect(placed.map((p) => p.status).sort()).toEqual([201, 409]);
      // Stored with its country code (P15): a bare 10-digit number is an Indian one.
      expect(await phoneOf(customer1)).toBe(
        `+91${placed.find((p) => p.status === 201)?.customerPhone ?? ''}`,
      );
    }
  });

  it('a refused order leaves the profile number null', async () => {
    await setPhone(customer1, null);
    const item = menuItem('Cold Coffee');
    await supabaseAdmin
      .from('menu_items')
      .update({ stock_quantity: 0 })
      .eq('id', item.id)
      .throwOnError();
    try {
      expectError(await checkout(customer1, '9876543210'), 400, 'INSUFFICIENT_STOCK');
      expect(await phoneOf(customer1)).toBeNull();
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ stock_quantity: item.stock_quantity })
        .eq('id', item.id)
        .throwOnError();
    }
  });

  it('a replay with the phone in other separators is a replay, not a reused key', async () => {
    const body = {
      storeId,
      items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
      idempotencyKey: randomUUID(),
      policyVersion: 0,
    };
    const send = (customerPhone: string) =>
      api()
        .post('/api/checkout')
        .set(auth(customer1.token))
        .send({ ...body, customerPhone });
    const first = await send('9876543210');
    const replay = await send('98765 43210');
    expect(first.status).toBe(201);
    expect(replay.status).toBeLessThan(300);
    expect(replay.body.error).toBeUndefined();
  });
});
