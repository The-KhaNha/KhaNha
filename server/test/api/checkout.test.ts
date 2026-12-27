import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { env } from '../../src/utils/env';
import { IntegrationError } from '../../src/utils/errors';
import { invalidate } from '../../src/utils/cache';
import { logger } from '../../src/utils/logger';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError, localExec, testAuthMatrix, type TestUser } from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

// P5 PR 06: POST /api/checkout and POST /api/orders/:id/abandon, against the fake provider.
useOrdersFixture();

const TRACKED = 'Blueberry Muffin';

function checkoutBody(overrides: Record<string, unknown> = {}) {
  return {
    storeId,
    customerPhone: '9876543210',
    items: [{ menuItemId: menuItem(TRACKED).id, quantity: 1 }],
    idempotencyKey: randomUUID(),
    // The demo store has no policy of its own: the default, version 0.
    policyVersion: 0,
    ...overrides,
  };
}

const checkout = (user: TestUser, body: Record<string, unknown>) =>
  api().post('/api/checkout').set(auth(user.token)).send(body);

const abandon = (user: TestUser, orderId: string) =>
  api().post(`/api/orders/${orderId}/abandon`).set(auth(user.token));

async function setStock(stock: number | null): Promise<void> {
  await supabaseAdmin
    .from('menu_items')
    .update({ stock_quantity: stock })
    .eq('id', menuItem(TRACKED).id)
    .throwOnError();
}

async function stock(): Promise<number | null> {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .select('stock_quantity')
    .eq('id', menuItem(TRACKED).id)
    .single()
    .throwOnError();
  return data.stock_quantity;
}

async function orderRow(id: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('status, idempotency_key, total_paise, policy_snapshot')
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}

async function paymentsFor(orderId: string) {
  const { data } = await supabaseAdmin
    .from('payments')
    .select('provider, gateway_order_id, amount_paise, state')
    .eq('order_id', orderId)
    .throwOnError();
  return data;
}

/** The fake provider refusing the next create, as a provider that cannot be reached does. */
function providerDown() {
  return vi
    .spyOn(gatewayFor('fake'), 'createOrder')
    .mockRejectedValueOnce(
      new IntegrationError('fake', 'createOrder', true, { cause: new Error('unreachable') }),
    );
}

afterEach(async () => {
  vi.restoreAllMocks();
  // A test here may leave a hold already run out: released now, or pg_cron's sweep returns its unit to the stock a
  // later test has just set.
  try {
    await supabaseAdmin.rpc('expire_holds').throwOnError();
  } finally {
    await setStock(null);
  }
});

testAuthMatrix('POST /api/checkout', (http) => http.post('/api/checkout').send(checkoutBody()));
testAuthMatrix('POST /api/orders/:id/abandon', (http) =>
  http.post(`/api/orders/${randomUUID()}/abandon`),
);

describe('POST /api/checkout — the request', () => {
  it.each([
    ['no idempotencyKey', { idempotencyKey: undefined }, 'idempotencyKey is required'],
    ['an idempotencyKey that is not a UUID', { idempotencyKey: 'x' }, 'must be a UUID'],
    ['no policyVersion', { policyVersion: undefined }, 'policyVersion is required'],
    ['a fractional policyVersion', { policyVersion: 1.5 }, 'whole number'],
    ['a negative policyVersion', { policyVersion: -1 }, 'must not be negative'],
    ['a policySummary that is not text', { policySummary: 1 }, 'must be text'],
    ['no storeId', { storeId: undefined }, 'storeId is required'],
    ['no items', { items: [] }, 'at least one item'],
    ['no phone', { customerPhone: undefined }, 'Please enter your phone number'],
    ['a blank phone', { customerPhone: '  ' }, 'Please enter your phone number'],
  ])('%s → 400 VALIDATION_ERROR', async (_label, overrides, message) => {
    const res = await checkout(customer1, checkoutBody(overrides));
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.message).toContain(message);
  });
});

describe('POST /api/checkout', () => {
  it('holds the stock on an unpaid order and answers where to pay, with the policy the customer agreed to', async () => {
    await setStock(5);
    const res = await checkout(customer1, checkoutBody());
    expect(res.status).toBe(201);
    const { order, payment } = res.body;
    expect(order).toMatchObject({
      status: 'PENDING_PAYMENT',
      paymentStatus: 'PENDING',
      payment: { state: 'CREATED', provider: 'fake' },
    });
    expect(new Date(order.holdExpiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(payment).toEqual({
      provider: 'fake',
      session: {
        mode: 'redirect',
        url: expect.stringMatching(/^\/api\/fake-gateway\/[0-9a-f-]{36}$/),
      },
      expiresAt: order.holdExpiresAt,
    });
    expect(await stock()).toBe(4);
    const row = await orderRow(order.id);
    expect(row.policy_snapshot).toMatchObject({ version: 0, template: 'STANDARD' });
    expect(await paymentsFor(order.id)).toEqual([
      expect.objectContaining({
        provider: 'fake',
        amount_paise: row.total_paise,
        state: 'CREATED',
      }),
    ]);
  });

  it('a replay of the key answers the same checkout and session, holding the stock once', async () => {
    await setStock(5);
    const body = checkoutBody();
    const first = await checkout(customer1, body);
    const again = await checkout(customer1, body);
    expect(again.status).toBe(201);
    expect(again.body.order.id).toBe(first.body.order.id);
    expect(again.body.payment.session).toEqual(first.body.payment.session);
    expect(await stock()).toBe(4);
    expect(await paymentsFor(first.body.order.id)).toHaveLength(1);
  });

  it("a replay after the default provider was switched answers through the payment's own provider", async () => {
    await setStock(5);
    const body = checkoutBody();
    const first = await checkout(customer1, body);
    const saved = {
      provider: env.PAYMENT_PROVIDER,
      appId: env.CASHFREE_APP_ID,
      secret: env.CASHFREE_SECRET_KEY,
    };
    env.PAYMENT_PROVIDER = 'cashfree';
    env.CASHFREE_APP_ID = 'switched-app-id';
    env.CASHFREE_SECRET_KEY = 'switched-secret';
    const other = vi.spyOn(gatewayFor('cashfree'), 'createOrder');
    try {
      const again = await checkout(customer1, body);
      expect(again.status).toBe(201);
      expect(again.body.payment.session).toEqual(first.body.payment.session);
      expect(other).not.toHaveBeenCalled();
      expect(await paymentsFor(first.body.order.id)).toHaveLength(1);
    } finally {
      env.PAYMENT_PROVIDER = saved.provider;
      env.CASHFREE_APP_ID = saved.appId;
      env.CASHFREE_SECRET_KEY = saved.secret;
    }
  });

  // The payment's own provider is resolved only for a session: a replay that needs none never asks for its keys.
  it("a replay that needs no session answers without the payment's provider, even with its keys gone", async () => {
    await setStock(5);
    const body = checkoutBody();
    const first = await checkout(customer1, body);
    const id = first.body.order.id as string;
    localExec(`update public.payments set provider = 'cashfree' where order_id = '${id}';
      update public.orders set hold_expires_at = now() - interval '1 minute' where id = '${id}';`);
    const saved = { appId: env.CASHFREE_APP_ID, secret: env.CASHFREE_SECRET_KEY };
    env.CASHFREE_APP_ID = undefined;
    env.CASHFREE_SECRET_KEY = undefined;
    try {
      const again = await checkout(customer1, body);
      // The hold ran out: CHECKOUT_EXPIRED, not a 503 for the missing Cashfree keys.
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('CHECKOUT_EXPIRED');
    } finally {
      env.CASHFREE_APP_ID = saved.appId;
      env.CASHFREE_SECRET_KEY = saved.secret;
    }
  });

  it.each([
    ['the café changed its policy', { policyVersion: 1 }],
    // An admin changed the Standard policy's free minutes: new terms under the same version.
    [
      'the terms changed under the same version',
      { policySummary: 'A full refund for 10 minutes.' },
    ],
  ])(
    '409 POLICY_CHANGED, holding nothing, when %s since the customer saw it',
    async (_label, seen) => {
      await setStock(5);
      const body = checkoutBody(seen);
      const res = await checkout(customer1, body);
      expectError(res, 409, 'POLICY_CHANGED');
      expect(res.body.error.details).toEqual({
        kind: 'policyChanged',
        version: 0,
        summary: expect.any(String),
      });
      expect(await stock()).toBe(5);
      const { count } = await supabaseAdmin
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('idempotency_key', body.idempotencyKey)
        .throwOnError();
      expect(count).toBe(0);
    },
  );

  // A provider whose create is not idempotent on our order id (Razorpay makes an order per create): the checkout passes
  // the order it attached, and a request that lost the race to attach answers with the winner's, never its own.
  describe('with a provider that makes an order per create', () => {
    function perCreateProvider(ignoreFirstAttachedId = false) {
      let made = 0;
      let ignored = !ignoreFirstAttachedId;
      return vi.spyOn(gatewayFor('fake'), 'createOrder').mockImplementation(async (input) => {
        const id =
          input.gatewayOrderId && ignored
            ? input.gatewayOrderId
            : `per_create_${made++}_${input.orderId}`;
        if (input.gatewayOrderId) ignored = true;
        return {
          gatewayOrderId: id,
          session: { mode: 'redirect', url: `https://pay.example/${id}` },
        };
      });
    }
    afterEach(() => vi.restoreAllMocks());

    it('a replay names the attached order and gets its session, with one payment', async () => {
      await setStock(5);
      const create = perCreateProvider();
      const body = checkoutBody();
      const first = await checkout(customer1, body);
      const again = await checkout(customer1, body);
      expect(again.status).toBe(201);
      expect(again.body.payment.session).toEqual(first.body.payment.session);
      expect(create.mock.calls[1]?.[0].gatewayOrderId).toBe(`per_create_0_${first.body.order.id}`);
      expect(await paymentsFor(first.body.order.id)).toHaveLength(1);
    });

    it('a request whose own provider order lost the race answers with the attached one', async () => {
      await setStock(5);
      const create = perCreateProvider(true);
      const body = checkoutBody();
      const first = await checkout(customer1, body);
      // The replay's create makes a new order (as a racing request's would); attaching it fails, so the attached
      // order's session is answered instead.
      const again = await checkout(customer1, body);
      expect(again.status).toBe(201);
      expect(again.body.payment.session).toEqual(first.body.payment.session);
      expect(await paymentsFor(first.body.order.id)).toHaveLength(1);
      // Every create carries the same customer, the recovering one too: Razorpay's popup is prefilled from it.
      const customers = create.mock.calls.map(([input]) => input.customer);
      expect(customers.length).toBeGreaterThanOrEqual(3);
      expect(new Set(customers.map((c) => c.phone))).toEqual(new Set([customers[0]?.phone]));
      expect(customers[0]?.phone).toBeTruthy();
    });

    it('a recovered session whose hold ran out meanwhile is 409 CHECKOUT_EXPIRED, never a session', async () => {
      await setStock(5);
      const create = perCreateProvider(true);
      const body = checkoutBody();
      const first = await checkout(customer1, body);
      // The hold runs out while the replay's own create is asked; its attach then loses to the first one.
      create.mockImplementationOnce(async (input) => {
        localExec(
          `update public.orders set hold_expires_at = now() - interval '1 second' where id = '${input.orderId}'`,
        );
        return {
          gatewayOrderId: `late_${input.orderId}`,
          session: { mode: 'redirect', url: `https://pay.example/late` },
        };
      });
      const again = await checkout(customer1, body);
      expectError(again, 409, 'CHECKOUT_EXPIRED');
      expect(await paymentsFor(first.body.order.id)).toHaveLength(1);
    });
  });

  it('409 PAYMENTS_NOT_ENABLED, before any stock is held, when no provider is configured', async () => {
    await setStock(5);
    const provider = env.PAYMENT_PROVIDER;
    env.PAYMENT_PROVIDER = 'none';
    try {
      expectError(await checkout(customer1, checkoutBody()), 409, 'PAYMENTS_NOT_ENABLED');
      expect(await stock()).toBe(5);
    } finally {
      env.PAYMENT_PROVIDER = provider;
    }
  });

  it('a provider that fails lets the checkout go (503); the retry with the same key gets a new order and a session', async () => {
    await setStock(5);
    const body = checkoutBody();
    providerDown();
    const failed = await checkout(customer1, body);
    expectError(failed, 503, 'PAYMENT_UNAVAILABLE');
    expect(await stock()).toBe(5);
    const { data: abandoned } = await supabaseAdmin
      .from('orders')
      .select('id, status, idempotency_key')
      .eq('user_id', customer1.id)
      .eq('status', 'ABANDONED')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()
      .throwOnError();
    expect(abandoned.idempotency_key).toBeNull();

    const retry = await checkout(customer1, body);
    expect(retry.status).toBe(201);
    expect(retry.body.order.id).not.toBe(abandoned.id);
    expect(retry.body.payment.session.url).toMatch(/^\/api\/fake-gateway\//);
    expect(await stock()).toBe(4);
  });

  it('a retry whose provider call fails leaves a checkout another request already paid for as it is', async () => {
    await setStock(5);
    const body = checkoutBody();
    const first = await checkout(customer1, body);
    expect(first.status).toBe(201);

    providerDown();
    expectError(await checkout(customer1, body), 503, 'PAYMENT_UNAVAILABLE');
    const row = await orderRow(first.body.order.id);
    expect(row.status).toBe('PENDING_PAYMENT');
    expect(row.idempotency_key).toBe(body.idempotencyKey);
    expect(await stock()).toBe(4);
    expect(await paymentsFor(first.body.order.id)).toHaveLength(1);

    // Still payable through the one session.
    const again = await checkout(customer1, body);
    expect(again.body.order.id).toBe(first.body.order.id);
    expect(again.body.payment.session).toEqual(first.body.payment.session);
  });
});

// P5 go-live: in production with a real provider, only a store with the real_payments flag takes money (one pilot
// store first). Production is played here by switching APP_ENV and the provider, as the tests above switch providers;
// the provider's own call is stubbed, so nothing leaves the machine.
describe('POST /api/checkout — real money, one store at a time', () => {
  const saved = {
    appEnv: env.APP_ENV,
    provider: env.PAYMENT_PROVIDER,
    keyId: env.RAZORPAY_KEY_ID,
    secret: env.RAZORPAY_KEY_SECRET,
    webhook: env.RAZORPAY_WEBHOOK_SECRET,
  };
  const flag = async (enabled: boolean, storeIds?: string[]) => {
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled, rules: storeIds ? { storeIds } : {} })
      .eq('key', 'real_payments')
      .throwOnError();
    invalidate();
  };
  const goLive = () => {
    env.APP_ENV = 'production';
    env.PAYMENT_PROVIDER = 'razorpay';
    env.RAZORPAY_KEY_ID = 'rzp_live_gate_test';
    env.RAZORPAY_KEY_SECRET = 'gate-test-secret';
    env.RAZORPAY_WEBHOOK_SECRET = 'gate-test-webhook';
  };
  afterEach(async () => {
    env.APP_ENV = saved.appEnv;
    env.PAYMENT_PROVIDER = saved.provider;
    env.RAZORPAY_KEY_ID = saved.keyId;
    env.RAZORPAY_KEY_SECRET = saved.secret;
    env.RAZORPAY_WEBHOOK_SECRET = saved.webhook;
    await flag(false);
  });

  it('409 PAYMENTS_NOT_ENABLED, before any stock is held, for a store without the flag', async () => {
    await setStock(5);
    await flag(true, [randomUUID()]);
    goLive();
    const create = vi.spyOn(gatewayFor('razorpay'), 'createOrder');
    expectError(await checkout(customer1, checkoutBody()), 409, 'PAYMENTS_NOT_ENABLED');
    expect(create).not.toHaveBeenCalled();
    expect(await stock()).toBe(5);
  });

  it("lets the flagged store's checkout reach the provider", async () => {
    await setStock(5);
    await flag(true, [storeId]);
    goLive();
    const create = vi
      .spyOn(gatewayFor('razorpay'), 'createOrder')
      .mockRejectedValueOnce(
        new IntegrationError('razorpay', 'createOrder', true, { cause: new Error('stubbed') }),
      );
    // The stub refuses, so the answer is the provider's 503, not the gate's 409: the gate let it through.
    expectError(await checkout(customer1, checkoutBody()), 503, 'PAYMENT_UNAVAILABLE');
    expect(create).toHaveBeenCalledOnce();
  });

  it('never gates staging or local: a test-mode provider moves no real money', async () => {
    await setStock(5);
    await flag(false);
    const res = await checkout(customer1, checkoutBody());
    expect(res.status).toBe(201);
  });

  it('never gates staging on a real provider either: its keys are test-mode', async () => {
    await setStock(5);
    await flag(false);
    env.APP_ENV = 'staging';
    env.PAYMENT_PROVIDER = 'razorpay';
    env.RAZORPAY_KEY_ID = 'rzp_test_gate_test';
    env.RAZORPAY_KEY_SECRET = 'gate-test-secret';
    env.RAZORPAY_WEBHOOK_SECRET = 'gate-test-webhook';
    const create = vi
      .spyOn(gatewayFor('razorpay'), 'createOrder')
      .mockRejectedValueOnce(
        new IntegrationError('razorpay', 'createOrder', true, { cause: new Error('stubbed') }),
      );
    expectError(await checkout(customer1, checkoutBody()), 503, 'PAYMENT_UNAVAILABLE');
    expect(create).toHaveBeenCalledOnce();
  });
});

describe('abandoned while the payment was being attached', () => {
  it('answers 409 CHECKOUT_EXPIRED, never a session for the abandoned order', async () => {
    // The customer lets the checkout go in the moment after attach_payment, before the order is read back.
    const rpc = supabaseAdmin.rpc.bind(supabaseAdmin);
    vi.spyOn(supabaseAdmin, 'rpc').mockImplementation(((
      fn: string,
      args: Record<string, unknown>,
    ) => {
      const call = rpc(fn as never, args as never);
      if (fn !== 'attach_payment') return call;
      return {
        throwOnError: () => ({
          then: (onDone: (v: unknown) => unknown, onFail: (e: unknown) => unknown) =>
            call
              .throwOnError()
              .then(async (result) => {
                await rpc('abandon_checkout', {
                  p_order_id: args.p_order_id as string,
                  p_reason: 'CUSTOMER_CANCELLED',
                }).throwOnError();
                return result;
              })
              .then(onDone, onFail),
        }),
      };
    }) as never);
    const res = await checkout(customer1, checkoutBody());
    expectError(res, 409, 'CHECKOUT_EXPIRED');
  });
});

describe('POST /api/orders/:id/abandon', () => {
  it('lets the customer’s checkout go and gives its stock back; a repeat answers the same; the key stays used', async () => {
    await setStock(5);
    const body = checkoutBody();
    const { body: started } = await checkout(customer1, body);
    const orderId = started.order.id as string;

    const res = await abandon(customer1, orderId);
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('ABANDONED');
    expect(await stock()).toBe(5);
    expect((await abandon(customer1, orderId)).body.order.status).toBe('ABANDONED');
    expect(await stock()).toBe(5);

    // The same checkout tried again: expired, never a second order.
    const replay = await checkout(customer1, body);
    expectError(replay, 409, 'CHECKOUT_EXPIRED');
    expect(replay.body.error.details).toMatchObject({ orderId });
  });

  it('404 for another customer’s checkout, which is left as it is', async () => {
    const { body: started } = await checkout(customer1, checkoutBody());
    expectError(await abandon(customer2, started.order.id), 404, 'NOT_FOUND');
    expect((await orderRow(started.order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('404 for an id that is not one', async () => {
    expectError(await abandon(customer1, 'not-a-uuid'), 404, 'NOT_FOUND');
    expectError(await abandon(customer1, randomUUID()), 404, 'NOT_FOUND');
  });

  it('409 INVALID_STATUS_TRANSITION for an order that is past payment', async () => {
    const placed = await placeOrder(customer1);
    expectError(await abandon(customer1, placed.body.order.id), 409, 'INVALID_STATUS_TRANSITION');
  });
});

/** The 5xx lines the error handler wrote ("Request failed") while the test ran: their fields, the error unserialized. */
function captureFailureLines() {
  const children: ReturnType<typeof logger.child>[] = [];
  const realChild = logger.child.bind(logger);
  vi.spyOn(logger, 'child').mockImplementation((...args) => {
    const child = realChild(...args);
    vi.spyOn(child, 'error');
    children.push(child);
    return child;
  });
  return () =>
    children
      .flatMap((child) => vi.mocked(child.error).mock.calls)
      .flatMap(([fields, message]) =>
        message === 'Request failed' && typeof fields === 'object'
          ? [fields as unknown as Record<string, unknown>]
          : [],
      );
}

describe('the 503 PAYMENT_UNAVAILABLE log line', () => {
  it('names the order and the provider and carries the provider’s error as err.cause', async () => {
    await setStock(5);
    const providerError = new IntegrationError('fake', 'createOrder', true, {
      cause: new Error('unreachable'),
    });
    vi.spyOn(gatewayFor('fake'), 'createOrder').mockRejectedValueOnce(providerError);
    const failures = captureFailureLines();

    expectError(await checkout(customer1, checkoutBody()), 503, 'PAYMENT_UNAVAILABLE');

    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('id')
      .eq('user_id', customer1.id)
      .eq('status', 'ABANDONED')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()
      .throwOnError();
    const lines = failures().filter((line) => line.code === 'PAYMENT_UNAVAILABLE');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ orderId: order.id, provider: 'fake', status: 503 });
    expect((lines[0]?.err as Error).cause).toBe(providerError);
  });

  it('still carries the provider’s error when releasing the checkout failed too (an AggregateError of both)', async () => {
    await setStock(5);
    const providerError = new IntegrationError('fake', 'createOrder', true, {
      cause: new Error('unreachable'),
    });
    let heldOrderId = '';
    vi.spyOn(gatewayFor('fake'), 'createOrder').mockImplementationOnce(async (request) => {
      heldOrderId = request.orderId;
      // Not an unpaid checkout any more, so abandon_checkout refuses it (INVALID_STATUS_TRANSITION).
      await supabaseAdmin
        .from('orders')
        .update({ status: 'PLACED' })
        .eq('id', request.orderId)
        .throwOnError();
      throw providerError;
    });
    const failures = captureFailureLines();

    expectError(await checkout(customer1, checkoutBody()), 503, 'PAYMENT_UNAVAILABLE');

    const lines = failures().filter((line) => line.code === 'PAYMENT_UNAVAILABLE');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ orderId: heldOrderId, provider: 'fake' });
    const cause = (lines[0]?.err as Error).cause;
    expect(cause).toBeInstanceOf(AggregateError);
    const { errors } = cause as AggregateError;
    expect(errors).toHaveLength(2);
    expect(errors[0]).toBe(providerError);
  });
});

describe('POST /api/checkout — an item of another store', () => {
  it('400 ITEM_NOT_FOUND, no order for the key, and that store’s stock untouched', async () => {
    const { data: foreign } = await supabaseAdmin
      .from('menu_items')
      .select('id, stock_quantity')
      .neq('store_id', storeId)
      .order('id')
      .limit(1)
      .single()
      .throwOnError();
    await supabaseAdmin
      .from('menu_items')
      .update({ stock_quantity: 5 })
      .eq('id', foreign.id)
      .throwOnError();
    try {
      const body = checkoutBody({ items: [{ menuItemId: foreign.id, quantity: 1 }] });
      expectError(await checkout(customer1, body), 400, 'ITEM_NOT_FOUND');
      const { data: after } = await supabaseAdmin
        .from('menu_items')
        .select('stock_quantity')
        .eq('id', foreign.id)
        .single()
        .throwOnError();
      expect(after.stock_quantity).toBe(5);
      const { count } = await supabaseAdmin
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('idempotency_key', body.idempotencyKey)
        .throwOnError();
      expect(count).toBe(0);
    } finally {
      await supabaseAdmin
        .from('menu_items')
        .update({ stock_quantity: foreign.stock_quantity })
        .eq('id', foreign.id)
        .throwOnError();
    }
  });
});

/** A checkout through the API (so with its payment), and the payment's row. */
async function startedCheckout() {
  const res = await checkout(customer1, checkoutBody());
  expect(res.status).toBe(201);
  const orderId = res.body.order.id as string;
  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select('id, gateway_order_id, amount_paise')
    .eq('order_id', orderId)
    .single()
    .throwOnError();
  return { orderId, payment };
}

const dropPayment = (orderId: string) =>
  localExec(`delete from public.payments where order_id = '${orderId}'`);

const attach = (orderId: string, gatewayOrderId: string, amountPaise: number) =>
  supabaseAdmin.rpc('attach_payment', {
    p_order_id: orderId,
    p_provider: 'fake',
    p_gateway_order_id: gatewayOrderId,
    p_amount_paise: amountPaise,
  });

async function paymentCreatedEvents(orderId: string) {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('aggregate_id, payload')
    .eq('type', 'payment.created')
    .eq('payload->>orderId', orderId)
    .throwOnError();
  return data;
}

describe('attach_payment', () => {
  it('the same provider order again returns the same payment, and payment.created is emitted once', async () => {
    const { orderId, payment } = await startedCheckout();
    const again = await attach(orderId, payment.gateway_order_id, payment.amount_paise);
    expect(again.error).toBeNull();
    expect(again.data).toBe(payment.id);
    expect(await paymentsFor(orderId)).toHaveLength(1);
    expect(await paymentCreatedEvents(orderId)).toEqual([
      { aggregate_id: payment.id, payload: { orderId, provider: 'fake' } },
    ]);
  });

  it('a different provider order for an order that has one raises, and changes nothing', async () => {
    const { orderId, payment } = await startedCheckout();
    const res = await attach(orderId, `other-${randomUUID()}`, payment.amount_paise);
    expect(res.error?.message).toContain('already has another payment');
    expect(await paymentsFor(orderId)).toEqual([
      expect.objectContaining({ gateway_order_id: payment.gateway_order_id }),
    ]);
    expect(await paymentCreatedEvents(orderId)).toHaveLength(1);
  });

  it('refuses an amount that is not the order’s total, attaching nothing; the right one then attaches', async () => {
    const { orderId, payment } = await startedCheckout();
    dropPayment(orderId);
    const gatewayOrderId = `manual-${randomUUID()}`;
    const wrong = await attach(orderId, gatewayOrderId, payment.amount_paise + 1);
    expect(wrong.error?.message).toContain('is not the order');
    expect(await paymentsFor(orderId)).toEqual([]);

    const right = await attach(orderId, gatewayOrderId, payment.amount_paise);
    expect(right.error).toBeNull();
    expect(await paymentsFor(orderId)).toEqual([
      expect.objectContaining({ gateway_order_id: gatewayOrderId, state: 'CREATED' }),
    ]);
  });

  it('CHECKOUT_EXPIRED for an order that no longer waits for payment, attaching nothing', async () => {
    const { orderId, payment } = await startedCheckout();
    expect((await abandon(customer1, orderId)).status).toBe(200);
    dropPayment(orderId);
    const res = await attach(orderId, payment.gateway_order_id, payment.amount_paise);
    expect(res.error?.code).toBe('P0001');
    expect(res.error?.message).toBe('CHECKOUT_EXPIRED');
    expect(JSON.parse(res.error?.details ?? '{}')).toMatchObject({ orderId });
    expect(await paymentsFor(orderId)).toEqual([]);
  });

  it('NOT_FOUND for an order that does not exist', async () => {
    const res = await attach(randomUUID(), 'x', 100);
    expect(res.error?.message).toBe('NOT_FOUND');
  });
});

describe('abandon_checkout with p_release_key', () => {
  it('returns false and keeps the key and the stock when a payment is attached', async () => {
    await setStock(5);
    const body = checkoutBody();
    const { body: started } = await checkout(customer1, body);
    const orderId = started.order.id as string;
    const res = await supabaseAdmin.rpc('abandon_checkout', {
      p_order_id: orderId,
      p_reason: 'PAYMENT_FAILED',
      p_release_key: true,
    });
    expect(res.error).toBeNull();
    expect(res.data).toBe(false);
    expect(await orderRow(orderId)).toMatchObject({
      status: 'PENDING_PAYMENT',
      idempotency_key: body.idempotencyKey,
    });
    expect(await stock()).toBe(4);
  });
});

describe('reset_demo_orders', () => {
  it('works with a payments row present, and removes it with its order', async () => {
    const { orderId } = await startedCheckout();
    expect(await paymentsFor(orderId)).toHaveLength(1);
    const res = await supabaseAdmin.rpc('reset_demo_orders');
    expect(res.error).toBeNull();
    expect(await paymentsFor(orderId)).toEqual([]);
    const { count } = await supabaseAdmin
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .throwOnError();
    expect(count).toBe(0);
  });
});

describe('a hold that has run out, before the sweep abandons it', () => {
  // The sweep runs every minute, so for up to a minute an expired checkout is still PENDING_PAYMENT. It must not get a
  // session or a payment then: the sweep would abandon an order that has one.
  async function expireHold(orderId: string): Promise<void> {
    await supabaseAdmin
      .from('orders')
      .update({ hold_expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('id', orderId)
      .throwOnError();
  }

  it('a replay answers 409 CHECKOUT_EXPIRED and asks the provider for nothing', async () => {
    const body = checkoutBody();
    const { body: started } = await checkout(customer1, body);
    await expireHold(started.order.id);
    const create = vi.spyOn(gatewayFor('fake'), 'createOrder');
    expectError(await checkout(customer1, body), 409, 'CHECKOUT_EXPIRED');
    expect(create).not.toHaveBeenCalled();
  });

  it('attach_payment refuses a replay of the payment already attached, CHECKOUT_EXPIRED', async () => {
    const { body: started } = await checkout(customer1, checkoutBody());
    const orderId = started.order.id as string;
    const [payment] = await paymentsFor(orderId);
    const replay = () =>
      supabaseAdmin.rpc('attach_payment', {
        p_order_id: orderId,
        p_provider: 'fake',
        p_gateway_order_id: payment!.gateway_order_id,
        p_amount_paise: payment!.amount_paise,
      });
    // Before the hold runs out, the replay answers the payment it attached.
    expect((await replay()).error).toBeNull();
    await expireHold(orderId);
    expect((await replay()).error?.message).toBe('CHECKOUT_EXPIRED');
  });

  it('attach_payment refuses it, CHECKOUT_EXPIRED', async () => {
    const { body: started } = await checkout(customer1, checkoutBody());
    const orderId = started.order.id as string;
    const [payment] = await paymentsFor(orderId);
    localExec(`delete from public.payments where order_id = '${orderId}'`);
    await expireHold(orderId);
    const { error } = await supabaseAdmin.rpc('attach_payment', {
      p_order_id: orderId,
      p_provider: 'fake',
      p_gateway_order_id: payment!.gateway_order_id,
      p_amount_paise: payment!.amount_paise,
    });
    expect(error?.message).toBe('CHECKOUT_EXPIRED');
    expect(await paymentsFor(orderId)).toEqual([]);
  });
});
