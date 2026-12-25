// P4 step 5, the Razorpay test-mode spike: the adapter against an emulator of Razorpay's documented REST API
// (razorpay.com/docs/api, read 21 December 2026), through the same contract as the fake; its auth, receipts,
// idempotency header, retries and webhook mapping; and, only when test keys are set, the parts of the contract a test
// can drive against the real API (paying needs a person at Razorpay's popup).
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { takesRealMoney } from '../../src/integrations/payments';
import {
  RAZORPAY_EVENT_ID_HEADER,
  RAZORPAY_SIGNATURE_HEADER,
  razorpayConfigFromEnv,
  razorpayGateway,
  signRazorpayWebhook,
  type RazorpayConfig,
} from '../../src/integrations/payments/razorpay';
import { env, parseEnv, productionProblems } from '../../src/utils/env';
import { IntegrationError } from '../../src/utils/errors';
import { gatewayContract, type PaymentWebhook } from './payments-port.contract';

const KEY_ID = 'rzp_test_emulated';
const KEY_SECRET = 'test-key-secret';
const WEBHOOK_SECRET = 'test-webhook-secret';

interface EmulatedRefund {
  id: string;
  entity: 'refund';
  amount: number;
  payment_id: string;
  receipt: string | null;
  notes: Record<string, string>;
  status: string;
  created_at: number;
}
interface EmulatedPayment {
  id: string;
  order_id: string;
  status: string;
  method: string;
  amount: number;
  fee: number;
  tax: number;
  created_at: number;
  refunds: EmulatedRefund[];
}
interface EmulatedOrder {
  id: string;
  amount: number;
  receipt: string;
  status: string;
  payments: EmulatedPayment[];
}

/** Razorpay as its docs describe it, in memory. Records every request so a test can read what was sent. */
function emulator() {
  const orders = new Map<string, EmulatedOrder>();
  const payments = new Map<string, EmulatedPayment>();
  const idempotency = new Map<string, { body: string; refund: EmulatedRefund }>();
  const requests: { method: string; path: string; headers: Headers; body: unknown }[] = [];
  let next = 1;
  const reply = (status: number, json: unknown) =>
    new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  const badRequest = (description: string) =>
    reply(400, { error: { code: 'BAD_REQUEST_ERROR', description } });
  const publicOrder = (o: EmulatedOrder) => ({ ...o, entity: 'order', payments: undefined });
  const publicPayment = (p: EmulatedPayment) => ({ ...p, entity: 'payment', refunds: undefined });

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const rawBody = init?.body ? String(init.body) : undefined;
    const body: unknown = rawBody ? JSON.parse(rawBody) : undefined;
    const method = init?.method ?? 'GET';
    const path = url.pathname.replace(/^\/v1/, '');
    requests.push({ method, path, headers, body });
    const expected = `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`;
    if (headers.get('authorization') !== expected)
      return reply(401, {
        error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' },
      });

    if (method === 'POST' && path === '/orders') {
      // A repeated receipt is a second order, as the real test mode does (seen 22 December 2026), not a 400.
      const b = body as { amount: number; receipt: string };
      const order: EmulatedOrder = {
        id: `order_${next++}`,
        amount: b.amount,
        receipt: b.receipt,
        status: 'created',
        payments: [],
      };
      orders.set(order.id, order);
      return reply(200, publicOrder(order));
    }
    if (method === 'GET' && path === '/orders') {
      const receipt = url.searchParams.get('receipt');
      const items = [...orders.values()].filter((o) => o.receipt === receipt).map(publicOrder);
      return reply(200, { entity: 'collection', count: items.length, items });
    }
    const o = /^\/orders\/([^/]+)(\/payments)?$/.exec(path);
    if (o) {
      const order = orders.get(decodeURIComponent(o[1] ?? ''));
      if (!order) return badRequest('The id provided does not exist');
      if (!o[2]) return reply(200, publicOrder(order));
      const items = order.payments.map(publicPayment);
      return reply(200, { entity: 'collection', count: items.length, items });
    }
    // The report's lists: rows created in [from, to] (whole seconds, both inclusive), count at a time from skip.
    if (method === 'GET' && (path === '/payments' || path === '/refunds')) {
      const from = Number(url.searchParams.get('from'));
      const to = Number(url.searchParams.get('to'));
      const count = Number(url.searchParams.get('count') ?? 10);
      const skip = Number(url.searchParams.get('skip') ?? 0);
      const rows =
        path === '/payments'
          ? [...payments.values()].map(publicPayment)
          : [...payments.values()].flatMap((pm) => pm.refunds);
      const items = rows
        .filter((row) => row.created_at >= from && row.created_at <= to)
        .slice(skip, skip + count);
      return reply(200, { entity: 'collection', count: items.length, items });
    }
    const one = /^\/payments\/([^/]+)$/.exec(path);
    if (method === 'GET' && one) {
      const found = payments.get(decodeURIComponent(one[1] ?? ''));
      return found
        ? reply(200, publicPayment(found))
        : badRequest('The id provided does not exist');
    }
    const p = /^\/payments\/([^/]+)\/(refund|refunds)$/.exec(path);
    const payment = p && payments.get(decodeURIComponent(p[1] ?? ''));
    if (!p || !payment) return badRequest('The id provided does not exist');
    if (method === 'GET' && p[2] === 'refunds')
      return reply(200, {
        entity: 'collection',
        count: payment.refunds.length,
        items: payment.refunds,
      });
    if (method === 'POST' && p[2] === 'refund') {
      const key = headers.get('x-refund-idempotency');
      const seen = key ? idempotency.get(key) : undefined;
      if (seen)
        return seen.body === rawBody
          ? reply(200, seen.refund)
          : reply(409, {
              error: { description: 'Different request with the same idempotency key' },
            });
      const b = body as { amount: number; receipt: string; notes: Record<string, string> };
      if (payment.status !== 'captured' && payment.status !== 'refunded')
        return badRequest('The payment has not been captured');
      if (payment.refunds.some((r) => r.receipt === b.receipt))
        return badRequest('Duplicate receipt found for this refund request.');
      const refunded = payment.refunds.reduce((sum, r) => sum + r.amount, 0);
      if (refunded + b.amount > payment.amount)
        return badRequest('The refund amount provided is greater than amount captured');
      const refund: EmulatedRefund = {
        id: `rfnd_${next++}`,
        entity: 'refund',
        amount: b.amount,
        payment_id: payment.id,
        receipt: b.receipt,
        notes: b.notes,
        status: 'processed',
        created_at: Math.floor(Date.now() / 1000),
      };
      payment.refunds.push(refund);
      if (refunded + b.amount === payment.amount) payment.status = 'refunded';
      if (key) idempotency.set(key, { body: rawBody ?? '', refund });
      return reply(200, refund);
    }
    return badRequest('not found');
  }) as typeof fetch;

  /** What a customer's successful UPI payment in the popup does to the order. */
  const pay = (gatewayOrderId: string) => {
    const order = orders.get(gatewayOrderId);
    if (!order) return;
    const payment: EmulatedPayment = {
      id: `pay_${next++}`,
      order_id: order.id,
      status: 'captured',
      method: 'upi',
      amount: order.amount,
      // 2% with the 18% GST on it inside, as Razorpay reports a fee.
      fee: Math.round(order.amount * 0.02),
      tax: Math.round(order.amount * 0.02 * (18 / 118)),
      created_at: Math.floor(Date.now() / 1000),
      refunds: [],
    };
    order.payments.push(payment);
    payments.set(payment.id, payment);
    order.status = 'paid';
  };

  /** Another payment on an order, in both indexes the emulator answers from (an order's payments and GET /payments). */
  const addPayment = (gatewayOrderId: string, fields: Partial<EmulatedPayment>) => {
    const order = orders.get(gatewayOrderId);
    const first = order?.payments[0];
    if (!order || !first) throw new Error(`no paid order ${gatewayOrderId}`);
    const payment: EmulatedPayment = { ...first, refunds: [], ...fields };
    order.payments.push(payment);
    payments.set(payment.id, payment);
  };

  return { fetch: fetchImpl, orders, requests, pay, addPayment };
}

const config = (fetchImpl: typeof fetch): RazorpayConfig => ({
  keyId: KEY_ID,
  keySecret: KEY_SECRET,
  webhookSecret: WEBHOOK_SECRET,
  fetch: fetchImpl,
});

/** Razorpay's webhook body and headers for one event, signed as Razorpay signs it. */
function signed(body: unknown, eventId = `evt_${randomUUID()}`, secret = WEBHOOK_SECRET) {
  const raw = JSON.stringify(body);
  return {
    rawBody: Buffer.from(raw),
    headers: {
      [RAZORPAY_SIGNATURE_HEADER]: signRazorpayWebhook(secret, raw),
      [RAZORPAY_EVENT_ID_HEADER]: eventId,
    },
  };
}

/** A payment.captured or payment.failed webhook for this outcome. */
function signedWebhook({ gatewayOrderId, status }: PaymentWebhook, secret = WEBHOOK_SECRET) {
  const paid = status === 'PAID';
  return signed(
    {
      entity: 'event',
      event: paid ? 'payment.captured' : 'payment.failed',
      contains: ['payment'],
      payload: {
        payment: {
          entity: {
            id: 'pay_1',
            entity: 'payment',
            amount: 25_000,
            order_id: gatewayOrderId,
            status: paid ? 'captured' : 'failed',
            method: 'upi',
          },
        },
      },
      created_at: 1797840000,
    },
    `evt_${gatewayOrderId}_${status}`,
    secret,
  );
}

const shared = emulator();
gatewayContract(() => razorpayGateway(config(shared.fetch)), {
  pay: async (id) => shared.pay(id),
  signedWebhook: (event) => signedWebhook(event),
});

const newOrder = (amountPaise = 12_345) => ({
  orderId: randomUUID(),
  amountPaise,
  customer: { id: randomUUID(), name: 'Ann', phone: '+91 98765-43210' },
  returnUrl: 'https://staging.example/orders/o1',
  notifyUrl: 'https://staging.example/api/webhooks/razorpay',
  expiresAt: new Date('2026-12-21T12:30:00.000Z'),
});

describe("the Razorpay adapter's settlement report", () => {
  const hour = 60 * 60 * 1000;
  const lastHour = () => {
    const now = new Date().getTime();
    return { from: new Date(now - hour), to: new Date(now + hour) };
  };

  it('lists a captured payment with its fee less the GST in it, and no failed attempt', async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
    rp.pay(gatewayOrderId);
    rp.addPayment(gatewayOrderId, { id: 'pay_failed', status: 'failed', fee: 0, tax: 0 });
    // fee 200 with 31 of GST in it: the ledger adds the GST back itself (GATEWAY_FEE_GST_BPS).
    expect(await gateway.listSettlements(lastHour())).toEqual([
      expect.objectContaining({
        kind: 'PAYMENT',
        gatewayOrderId,
        amountPaise: 10_000,
        feePaise: 169,
      }),
    ]);
  });

  it("names a processed refund's order through its payment, even a payment from before the window", async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
    rp.pay(gatewayOrderId);
    const payment = rp.orders.get(gatewayOrderId)!.payments[0]!;
    payment.created_at -= 2 * 24 * 60 * 60;
    const refundId = randomUUID();
    await gateway.refund({ gatewayOrderId, refundId, amountPaise: 4_000, note: 'test' });
    expect(await gateway.listSettlements(lastHour())).toEqual([
      expect.objectContaining({
        kind: 'REFUND',
        gatewayOrderId,
        refundId,
        amountPaise: 4_000,
        feePaise: 0,
      }),
    ]);
    expect(rp.requests.some((r) => r.path === `/payments/${payment.id}`)).toBe(true);
  });

  it('lists a refund made days before the window and processed since (its time is its creation)', async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
    rp.pay(gatewayOrderId);
    const payment = rp.orders.get(gatewayOrderId)!.payments[0]!;
    const refundId = randomUUID();
    await gateway.refund({ gatewayOrderId, refundId, amountPaise: 4_000, note: 'test' });
    const tenDays = 10 * 24 * 60 * 60;
    payment.created_at -= tenDays;
    payment.refunds[0]!.created_at -= tenDays;
    const items = await gateway.listSettlements(lastHour());
    expect(items).toEqual([expect.objectContaining({ kind: 'REFUND', refundId })]);
  });

  it("keeps to the report's exact range: a row from the second before it is left out", async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
    rp.pay(gatewayOrderId);
    const at = rp.orders.get(gatewayOrderId)!.payments[0]!.created_at * 1000;
    // Razorpay's query is whole seconds, so it returns the row; [from, to) starts half a second after it.
    expect(
      await gateway.listSettlements({ from: new Date(at + 500), to: new Date(at + 1500) }),
    ).toEqual([]);
    expect(
      await gateway.listSettlements({ from: new Date(at), to: new Date(at + 1000) }),
    ).toHaveLength(1);
  });

  it('reads every page of a busy day', async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    for (let i = 0; i < 101; i += 1) {
      const { gatewayOrderId } = await gateway.createOrder(newOrder(1_000));
      rp.pay(gatewayOrderId);
    }
    expect(await gateway.listSettlements(lastHour())).toHaveLength(101);
  });
});

describe('the Razorpay adapter', () => {
  it('sends paise and our order id as the receipt, with Basic auth, and opens the order in Checkout', async () => {
    const rp = emulator();
    const input = newOrder();
    const created = await razorpayGateway(config(rp.fetch)).createOrder(input);
    expect(created).toEqual({
      gatewayOrderId: 'order_1',
      session: {
        mode: 'sdk',
        provider: 'razorpay',
        keyId: KEY_ID,
        orderId: 'order_1',
        returnUrl: input.returnUrl,
        prefill: { name: 'Ann', contact: '+919876543210' },
      },
    });
    // Nothing personal is sent to the API: the customer's details go only into the popup, as the prefill.
    expect(rp.requests[0]?.body).toEqual({
      amount: 12_345,
      currency: 'INR',
      receipt: input.orderId,
    });
  });

  // Razorpay makes an order per create, a repeated receipt included (test mode, 22 December 2026): a retry that names
  // the attached order reads it back by id and never opens a second one.
  it('reads the attached order back by id on a retry instead of opening a second order', async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const input = newOrder();
    const first = await gateway.createOrder(input);
    const again = await gateway.createOrder({ ...input, gatewayOrderId: first.gatewayOrderId });
    expect(again).toEqual(first);
    expect(rp.orders.size).toBe(1);
    expect(rp.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /orders',
      `GET /orders/${first.gatewayOrderId}`,
    ]);
  });

  it('retries a read on a 5xx and succeeds; never repeats a write', async () => {
    const rp = emulator();
    const { gatewayOrderId } = await razorpayGateway(config(rp.fetch)).createOrder(newOrder());
    let failures = 1;
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      if (failures-- > 0) return new Response('{}', { status: 503 });
      return rp.fetch(input, init);
    }) as typeof fetch;
    await expect(
      razorpayGateway(config(flaky)).getOrderStatus(gatewayOrderId),
    ).resolves.toMatchObject({ status: 'PENDING' });

    let calls = 0;
    const down = (async () => {
      calls += 1;
      return new Response('{}', { status: 502 });
    }) as typeof fetch;
    const err = await razorpayGateway(config(down))
      .createOrder(newOrder())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IntegrationError);
    expect(err).toMatchObject({ provider: 'razorpay', retryable: true });
    expect(calls).toBe(1);
  });

  it('reports a body that breaks off after the headers as retryable, not as a bad shape', async () => {
    let calls = 0;
    const broken = (async () => {
      calls += 1;
      const body = new ReadableStream({
        start(controller) {
          controller.error(new TypeError('terminated'));
        },
      });
      return new Response(body, { status: 200 });
    }) as typeof fetch;
    await expect(razorpayGateway(config(broken)).createOrder(newOrder())).rejects.toMatchObject({
      provider: 'razorpay',
      retryable: true,
    });
    expect(calls).toBe(1);
  });

  it('keeps an order with a failed attempt PENDING: the customer may try again in the popup', async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder());
    const order = rp.orders.get(gatewayOrderId);
    if (order) order.status = 'attempted';
    await expect(gateway.getOrderStatus(gatewayOrderId)).resolves.toMatchObject({
      status: 'PENDING',
      method: 'none',
    });
    rp.pay(gatewayOrderId);
    await expect(gateway.getOrderStatus(gatewayOrderId)).resolves.toEqual({
      gatewayOrderId,
      status: 'PAID',
      amountPaise: 12_345,
      method: 'upi',
    });
  });

  it('refunds the captured payment under our id as receipt and idempotency key, noting the order', async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
    rp.pay(gatewayOrderId);
    const refundId = randomUUID();
    await gateway.refund({ gatewayOrderId, refundId, amountPaise: 4_000, note: 'Cancelled' });
    const sent = rp.requests.find((r) => r.method === 'POST' && r.path.endsWith('/refund'));
    expect(sent?.headers.get('x-refund-idempotency')).toBe(refundId);
    expect(sent?.body).toEqual({
      amount: 4_000,
      speed: 'normal',
      receipt: refundId,
      notes: { order_id: gatewayOrderId, note: 'Cancelled' },
    });
  });

  it('refuses a refund id reused for a different amount', async () => {
    const rp = emulator();
    const gateway = razorpayGateway(config(rp.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
    rp.pay(gatewayOrderId);
    const refund = { gatewayOrderId, refundId: randomUUID(), amountPaise: 4_000, note: 'n' };
    await gateway.refund(refund);
    await expect(gateway.refund({ ...refund, amountPaise: 3_000 })).rejects.toMatchObject({
      retryable: false,
    });
  });

  it('reads a refund webhook back to our refund id and the order noted on it, keyed by its event id', () => {
    const gateway = razorpayGateway(config(emulator().fetch));
    const refundId = randomUUID();
    const { rawBody, headers } = signed(
      {
        entity: 'event',
        event: 'refund.processed',
        contains: ['refund', 'payment'],
        payload: {
          refund: {
            entity: {
              id: 'rfnd_1',
              amount: 6_000,
              payment_id: 'pay_1',
              receipt: refundId,
              notes: { order_id: 'order_9' },
              status: 'processed',
            },
          },
          payment: { entity: { id: 'pay_1', order_id: 'order_9', status: 'refunded' } },
        },
      },
      'evt_refund_1',
    );
    expect(gateway.verifyWebhook(rawBody, headers)).toEqual({
      kind: 'refund',
      eventId: 'evt_refund_1',
      gatewayOrderId: 'order_9',
      refundId,
      status: 'PROCESSED',
    });
  });

  it('refuses a webhook signed with another secret or the API key, or without its event id', () => {
    const gateway = razorpayGateway(config(emulator().fetch));
    const event = { gatewayOrderId: 'order_1', status: 'PAID' } as const;
    for (const secret of ['another-secret', KEY_SECRET]) {
      const other = signedWebhook(event, secret);
      expect(gateway.verifyWebhook(other.rawBody, other.headers)).toBeNull();
    }
    const good = signedWebhook(event);
    expect(
      gateway.verifyWebhook(good.rawBody, {
        [RAZORPAY_SIGNATURE_HEADER]: good.headers[RAZORPAY_SIGNATURE_HEADER],
      }),
    ).toBeNull();
  });
});

describe('Razorpay in the environment', () => {
  const base = {
    APP_ENV: 'local',
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_SECRET_KEY: 'sb_secret_x',
  };

  it('needs its key and its webhook secret when it is the provider', () => {
    const keys = {
      RAZORPAY_KEY_ID: 'rzp_test_a',
      RAZORPAY_KEY_SECRET: 'b',
      RAZORPAY_WEBHOOK_SECRET: 'c',
    };
    expect(parseEnv({ ...base, PAYMENT_PROVIDER: 'razorpay' }).ok).toBe(false);
    expect(
      parseEnv({
        ...base,
        PAYMENT_PROVIDER: 'razorpay',
        ...keys,
        RAZORPAY_WEBHOOK_SECRET: undefined,
      }).ok,
    ).toBe(false);
    expect(parseEnv({ ...base, PAYMENT_PROVIDER: 'razorpay', ...keys }).ok).toBe(true);
  });

  // Staging is always test mode, production always live (the user, 22 December 2026).
  it.each([
    ['local', 'rzp_live_a', false],
    ['staging', 'rzp_live_a', false],
    ['staging', 'rzp_test_a', true],
    ['production', 'rzp_test_a', false],
    ['production', 'rzp_live_a', true],
  ])('in %s, the key %s is accepted: %s', (APP_ENV, RAZORPAY_KEY_ID, accepted) => {
    const parsed = parseEnv({
      ...base,
      APP_ENV,
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET: 'b',
      RAZORPAY_WEBHOOK_SECRET: 'c',
    });
    // Accepted means the whole environment parses, not only that the key is not the complaint.
    expect(parsed.ok).toBe(accepted);
    if (!parsed.ok) expect(parsed.problems).toContain('RAZORPAY_KEY_ID');
  });

  // P5 go-live: Razorpay is the provider. The live-key rule above keeps test keys out of production; which stores
  // take real money is the real_payments flag (takesRealMoney).
  it('is accepted in production', () => {
    expect(
      productionProblems({
        APP_ENV: 'production',
        CLIENT_ORIGIN: ['https://app.example'],
        GIT_COMMIT: 'abc',
        TRUST_PROXY_HOPS: 1,
        MEDIA_STORAGE: 's3',
        PAYMENT_PROVIDER: 'razorpay',
        WHATSAPP_PROVIDER: 'none',
        ADMIN_MFA_REQUIRED: true,
      }),
    ).toEqual([]);
  });
});

// P5 go-live: what counts as real money. Only production with a provider; staging's test mode and the fake do not.
describe('takesRealMoney', () => {
  const saved = { appEnv: env.APP_ENV, provider: env.PAYMENT_PROVIDER };
  afterEach(() => {
    env.APP_ENV = saved.appEnv;
    env.PAYMENT_PROVIDER = saved.provider;
  });

  it.each([
    ['production', 'razorpay', true],
    ['production', 'none', false],
    ['staging', 'razorpay', false],
    ['local', 'fake', false],
  ] as const)('%s with %s: %s', (appEnv, provider, real) => {
    env.APP_ENV = appEnv;
    env.PAYMENT_PROVIDER = provider;
    expect(takesRealMoney()).toBe(real);
  });
});

// The real test mode, only with test keys in server/.env (never in CI): what a test can drive without a person paying.
const live = razorpayConfigFromEnv();
describe.skipIf(!live?.keyId.startsWith('rzp_test_'))('Razorpay test mode (live)', () => {
  const gateway = () => razorpayGateway(live as RazorpayConfig);

  it("reads the last week's report in the port's shape", async () => {
    const week = 7 * 24 * 60 * 60 * 1000;
    const to = new Date();
    const items = await gateway().listSettlements({ from: new Date(to.getTime() - week), to });
    for (const item of items) {
      expect(item.gatewayOrderId).toMatch(/^order_/);
      expect(item.amountPaise).toBeGreaterThan(0);
      expect(item.feePaise).toBeGreaterThanOrEqual(0);
      expect(Number.isNaN(Date.parse(item.settledAt))).toBe(false);
    }
  });

  it('reads the attached order back on a retry, reads it PENDING, and refuses a changed amount', async () => {
    const input = newOrder(10_000);
    const first = await gateway().createOrder(input);
    const again = await gateway().createOrder({ ...input, gatewayOrderId: first.gatewayOrderId });
    expect(again).toEqual(first);
    await expect(gateway().getOrderStatus(first.gatewayOrderId)).resolves.toMatchObject({
      status: 'PENDING',
      amountPaise: 10_000,
    });
    await expect(
      gateway().createOrder({
        ...input,
        amountPaise: 15_000,
        gatewayOrderId: first.gatewayOrderId,
      }),
    ).rejects.toBeInstanceOf(IntegrationError);
    await expect(gateway().getRefund(first.gatewayOrderId, randomUUID())).resolves.toBeNull();
  });

  it('fails a status read of an unknown order as an IntegrationError', async () => {
    await expect(gateway().getOrderStatus('order_doesnotexist0')).rejects.toBeInstanceOf(
      IntegrationError,
    );
  });
});
