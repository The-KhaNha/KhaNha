// P4 step 5, the Cashfree sandbox spike: the adapter against an emulator of Cashfree's documented REST API (API version
// 2026-01-01, cashfree.com/docs read 21 December 2026), through the same contract as the fake; its unit conversion,
// headers, retries and webhook mapping; and, only when sandbox keys are set, the parts of the contract a test can drive
// against the real sandbox (paying needs a person at Cashfree's page).
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CASHFREE_API_VERSION,
  CASHFREE_SIGNATURE_HEADER,
  CASHFREE_TIMESTAMP_HEADER,
  cashfreeConfigFromEnv,
  cashfreeGateway,
  signCashfreeWebhook,
  type CashfreeConfig,
} from '../../src/integrations/payments/cashfree';
import { parseEnv, productionProblems } from '../../src/utils/env';
import { IntegrationError } from '../../src/utils/errors';
import { decimalRupeesToPaise, paiseToDecimalRupees } from '../../src/utils/money';
import { gatewayContract, type PaymentWebhook } from './payments-port.contract';

const SECRET = 'test-secret-key';

interface EmulatedOrder {
  order_id: string;
  order_amount: number;
  order_status: string;
  payment_session_id: string;
  refunds: Map<string, Record<string, unknown>>;
}

/** Cashfree as its docs describe it, in memory. Records every request so a test can read what was sent. */
function emulator() {
  const orders = new Map<string, EmulatedOrder>();
  const requests: { method: string; path: string; headers: Headers; body: unknown }[] = [];
  let nextRefund = 1;
  const reply = (status: number, json: unknown) =>
    new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    const method = init?.method ?? 'GET';
    const path = url.pathname.replace(/^\/pg/, '');
    requests.push({ method, path, headers, body });
    if (headers.get('x-client-secret') !== SECRET || !headers.get('x-api-version'))
      return reply(401, { type: 'authentication_error', message: 'authentication Failed' });

    if (method === 'POST' && path === '/orders') {
      const b = body as { order_id: string; order_amount: number };
      if (orders.has(b.order_id))
        return reply(409, {
          code: 'order_already_exists',
          message: 'order with same id is already present',
        });
      const order: EmulatedOrder = {
        order_id: b.order_id,
        order_amount: b.order_amount,
        order_status: 'ACTIVE',
        payment_session_id: `session_${b.order_id}`,
        refunds: new Map(),
      };
      orders.set(b.order_id, order);
      return reply(200, { ...order, refunds: undefined, cf_order_id: 1 });
    }
    const m = /^\/orders\/([^/]+)(\/payments|\/refunds(?:\/([^/]+))?)?$/.exec(path);
    const order = m && orders.get(decodeURIComponent(m[1] ?? ''));
    if (!m || !order) return reply(404, { code: 'order_not_found', message: 'order not found' });
    const [, , tail, refundId] = m;
    if (method === 'GET' && !tail) return reply(200, { ...order, refunds: undefined });
    if (method === 'GET' && tail === '/payments')
      return reply(
        200,
        order.order_status === 'PAID' ? [{ payment_status: 'SUCCESS', payment_group: 'upi' }] : [],
      );
    if (method === 'GET' && refundId) {
      const refund = order.refunds.get(refundId);
      return refund ? reply(200, refund) : reply(404, { code: 'refund_not_found' });
    }
    if (method === 'POST' && tail === '/refunds') {
      const b = body as { refund_id: string; refund_amount: number };
      if (order.order_status !== 'PAID')
        return reply(400, { code: 'refund_request_invalid', message: 'order is not paid' });
      if (order.refunds.has(b.refund_id)) return reply(409, { code: 'refund_already_exists' });
      const refunded = [...order.refunds.values()].reduce(
        (sum, r) => sum + decimalRupeesToPaise(r.refund_amount as number),
        0,
      );
      if (
        refunded + decimalRupeesToPaise(b.refund_amount) >
        decimalRupeesToPaise(order.order_amount)
      )
        return reply(400, { code: 'refund_amount_invalid', message: 'more than was paid' });
      const refund = {
        refund_id: b.refund_id,
        cf_refund_id: String(nextRefund++),
        order_id: order.order_id,
        refund_amount: b.refund_amount,
        refund_status: 'SUCCESS',
      };
      order.refunds.set(b.refund_id, refund);
      return reply(200, refund);
    }
    return reply(404, { code: 'not_found' });
  }) as typeof fetch;

  return { fetch: fetchImpl, orders, requests };
}

const config = (fetchImpl: typeof fetch): CashfreeConfig => ({
  appId: 'test-app-id',
  secretKey: SECRET,
  environment: 'sandbox',
  fetch: fetchImpl,
});

/** A Cashfree payment webhook for this outcome, signed as Cashfree signs it. */
function signedWebhook({ gatewayOrderId, status }: PaymentWebhook, secret = SECRET) {
  const body = JSON.stringify({
    type: status === 'PAID' ? 'PAYMENT_SUCCESS_WEBHOOK' : 'PAYMENT_FAILED_WEBHOOK',
    event_time: '2026-12-21T12:00:00+05:30',
    data: {
      order: { order_id: gatewayOrderId, order_amount: 250 },
      payment: {
        cf_payment_id: 9876543,
        payment_status: status === 'PAID' ? 'SUCCESS' : 'FAILED',
        payment_group: 'upi',
      },
      customer_details: { customer_phone: '9876543210' },
    },
  });
  const timestamp = '1797840000000';
  return {
    rawBody: Buffer.from(body),
    headers: {
      [CASHFREE_SIGNATURE_HEADER]: signCashfreeWebhook(secret, timestamp, body),
      [CASHFREE_TIMESTAMP_HEADER]: timestamp,
    },
  };
}

const shared = emulator();
gatewayContract(() => cashfreeGateway(config(shared.fetch)), {
  pay: async (id) => {
    const order = shared.orders.get(id);
    if (order) order.order_status = 'PAID';
  },
  signedWebhook: (event) => signedWebhook(event),
  settlements: false,
});

const newOrder = (amountPaise = 12_345) => ({
  orderId: randomUUID(),
  amountPaise,
  customer: { id: randomUUID(), name: 'Ann', phone: '+91 98765-43210' },
  returnUrl: 'https://staging.example/checkout/return?o=1',
  notifyUrl: 'https://staging.example/api/webhooks/cashfree',
  expiresAt: new Date('2026-12-21T12:30:00.000Z'),
});

describe('the Cashfree adapter', () => {
  it('sends decimal rupees, its keys and API version, and opens the order as an SDK session', async () => {
    const cf = emulator();
    const input = newOrder();
    const created = await cashfreeGateway(config(cf.fetch)).createOrder(input);
    expect(created).toEqual({
      gatewayOrderId: input.orderId,
      session: {
        mode: 'sdk',
        provider: 'cashfree',
        sessionId: `session_${input.orderId}`,
        environment: 'sandbox',
      },
    });
    const sent = cf.requests[0];
    expect(sent?.headers.get('x-client-id')).toBe('test-app-id');
    expect(sent?.headers.get('x-api-version')).toBe(CASHFREE_API_VERSION);
    expect(sent?.body).toEqual({
      order_id: input.orderId,
      order_amount: 123.45,
      order_currency: 'INR',
      customer_details: {
        customer_id: input.customer.id.replaceAll('-', ''),
        customer_phone: '9876543210',
        customer_name: 'Ann',
      },
      order_meta: { return_url: input.returnUrl, notify_url: input.notifyUrl },
      order_expiry_time: '2026-12-21T12:30:00.000Z',
    });
  });

  it('refuses an order without a phone before calling Cashfree, which requires one', async () => {
    const cf = emulator();
    await expect(
      cashfreeGateway(config(cf.fetch)).createOrder({
        ...newOrder(),
        customer: { id: randomUUID() },
      }),
    ).rejects.toMatchObject({ provider: 'cashfree', retryable: false });
    expect(cf.requests).toEqual([]);
  });

  // decimalRupeesToPaise throws a RangeError, which the error handler would answer as a 500 of ours.
  it('takes an amount that is not whole paise for a provider failure, not a crash of ours', async () => {
    const cf = emulator();
    const { gatewayOrderId } = await cashfreeGateway(config(cf.fetch)).createOrder(newOrder());
    const odd = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await cf.fetch(input, init);
      const body = (await res.json()) as Record<string, unknown>;
      return Response.json({ ...body, order_amount: 1.234 }, { status: res.status });
    }) as typeof fetch;
    await expect(cashfreeGateway(config(odd)).getOrderStatus(gatewayOrderId)).rejects.toMatchObject(
      {
        provider: 'cashfree',
        retryable: false,
      },
    );
  });

  it('retries a read on a 5xx and succeeds; never repeats a write', async () => {
    const cf = emulator();
    const gateway = cashfreeGateway(config(cf.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder());
    let failures = 1;
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      if (failures-- > 0) return new Response('{}', { status: 503 });
      return cf.fetch(input, init);
    }) as typeof fetch;
    const reader = cashfreeGateway(config(flaky));
    await expect(reader.getOrderStatus(gatewayOrderId)).resolves.toMatchObject({
      status: 'PENDING',
    });

    let calls = 0;
    const down = (async () => {
      calls += 1;
      return new Response('{}', { status: 502 });
    }) as typeof fetch;
    const err = await cashfreeGateway(config(down))
      .createOrder(newOrder())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IntegrationError);
    expect(err).toMatchObject({ retryable: true });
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
    await expect(cashfreeGateway(config(broken)).createOrder(newOrder())).rejects.toMatchObject({
      provider: 'cashfree',
      retryable: true,
    });
    expect(calls).toBe(1);
  });

  it('reports an unreachable Cashfree as a retryable IntegrationError', async () => {
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await expect(
      cashfreeGateway(config(offline)).getOrderStatus(randomUUID()),
    ).rejects.toMatchObject({ provider: 'cashfree', retryable: true });
  });

  it('maps a paid order to its payment method', async () => {
    const cf = emulator();
    const gateway = cashfreeGateway(config(cf.fetch));
    const { gatewayOrderId } = await gateway.createOrder(newOrder());
    const order = cf.orders.get(gatewayOrderId);
    if (order) order.order_status = 'PAID';
    await expect(gateway.getOrderStatus(gatewayOrderId)).resolves.toEqual({
      gatewayOrderId,
      status: 'PAID',
      amountPaise: 12_345,
      method: 'upi',
    });
  });

  it("reads a refund webhook back to our refund id, keyed by Cashfree's refund and its state", () => {
    const gateway = cashfreeGateway(config(emulator().fetch));
    const refundId = randomUUID();
    const body = JSON.stringify({
      type: 'REFUND_STATUS_WEBHOOK',
      data: {
        refund: {
          cf_refund_id: 77,
          refund_id: refundId.replaceAll('-', ''),
          order_id: 'order-1',
          refund_status: 'SUCCESS',
          refund_amount: 60,
        },
      },
    });
    const timestamp = '1797840000000';
    expect(
      gateway.verifyWebhook(Buffer.from(body), {
        [CASHFREE_SIGNATURE_HEADER]: signCashfreeWebhook(SECRET, timestamp, body),
        [CASHFREE_TIMESTAMP_HEADER]: timestamp,
      }),
    ).toEqual({
      kind: 'refund',
      eventId: 'refund:77:SUCCESS',
      gatewayOrderId: 'order-1',
      refundId,
      status: 'PROCESSED',
    });
  });

  it('refuses a webhook signed with another key, or with its timestamp changed', () => {
    const gateway = cashfreeGateway(config(emulator().fetch));
    const other = signedWebhook({ gatewayOrderId: 'o', status: 'PAID' }, 'another-secret');
    expect(gateway.verifyWebhook(other.rawBody, other.headers)).toBeNull();
    const good = signedWebhook({ gatewayOrderId: 'o', status: 'PAID' });
    expect(
      gateway.verifyWebhook(good.rawBody, { ...good.headers, [CASHFREE_TIMESTAMP_HEADER]: '1' }),
    ).toBeNull();
  });
});

describe('decimal rupees', () => {
  it('round-trip every paise amount exactly, and refuse a fraction of a paisa', () => {
    for (const paise of [1, 99, 100, 12_345, 199_999, 2_000_000])
      expect(decimalRupeesToPaise(paiseToDecimalRupees(paise))).toBe(paise);
    expect(paiseToDecimalRupees(12_345)).toBe(123.45);
    expect(() => decimalRupeesToPaise(1.234)).toThrow(RangeError);
  });
});

describe('Cashfree in the environment', () => {
  const base = {
    APP_ENV: 'local',
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_SECRET_KEY: 'sb_secret_x',
  };

  it('needs both keys when it is the provider', () => {
    expect(parseEnv({ ...base, PAYMENT_PROVIDER: 'cashfree' }).ok).toBe(false);
    expect(
      parseEnv({
        ...base,
        PAYMENT_PROVIDER: 'cashfree',
        CASHFREE_APP_ID: 'a',
        CASHFREE_SECRET_KEY: 'b',
      }).ok,
    ).toBe(true);
  });

  // Staging is always Cashfree's sandbox, production always its live environment (the user, 22 December 2026).
  it.each([
    ['local', 'production', false],
    ['staging', 'production', false],
    ['staging', 'sandbox', true],
    ['production', 'sandbox', false],
    ['production', 'production', true],
  ])('in %s, CASHFREE_ENV=%s is accepted: %s', (APP_ENV, CASHFREE_ENV, accepted) => {
    const parsed = parseEnv({
      ...base,
      APP_ENV,
      PAYMENT_PROVIDER: 'cashfree',
      CASHFREE_APP_ID: 'a',
      CASHFREE_SECRET_KEY: 'b',
      CASHFREE_ENV,
    });
    // Accepted means the whole environment parses, not only that CASHFREE_ENV is not the complaint.
    expect(parsed.ok).toBe(accepted);
    if (!parsed.ok) expect(parsed.problems).toContain('CASHFREE_ENV');
  });

  it('is refused in production: the spike runs on staging and nowhere money is real', () => {
    expect(
      productionProblems({
        APP_ENV: 'production',
        CLIENT_ORIGIN: ['https://app.example'],
        GIT_COMMIT: 'abc',
        TRUST_PROXY_HOPS: 1,
        MEDIA_STORAGE: 's3',
        PAYMENT_PROVIDER: 'cashfree',
        WHATSAPP_PROVIDER: 'none',
        ADMIN_MFA_REQUIRED: true,
      }),
    ).toEqual([expect.stringContaining('PAYMENT_PROVIDER=cashfree')]);
  });
});

// The real sandbox, only with its test keys in server/.env (never in CI): what a test can drive without a person paying.
const live = cashfreeConfigFromEnv();
describe.skipIf(!live || live.environment !== 'sandbox')('the Cashfree sandbox (live)', () => {
  const gateway = () => cashfreeGateway(live as CashfreeConfig);

  it('creates an order idempotently, reads it PENDING, and refuses a changed amount', async () => {
    const input = newOrder(10_000);
    input.expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const first = await gateway().createOrder(input);
    const again = await gateway().createOrder(input);
    expect(again).toEqual(first);
    await expect(gateway().getOrderStatus(first.gatewayOrderId)).resolves.toMatchObject({
      status: 'PENDING',
      amountPaise: 10_000,
    });
    await expect(gateway().createOrder({ ...input, amountPaise: 15_000 })).rejects.toBeInstanceOf(
      IntegrationError,
    );
    await expect(gateway().getRefund(first.gatewayOrderId, randomUUID())).resolves.toBeNull();
  });

  it('refuses the settlement report, not built while Razorpay is the provider, without retrying', async () => {
    const at = new Date();
    await expect(gateway().listSettlements({ from: at, to: at })).rejects.toMatchObject({
      constructor: IntegrationError,
      retryable: false,
    });
  });

  it('fails a status read of an unknown order as an IntegrationError', async () => {
    await expect(gateway().getOrderStatus(randomUUID())).rejects.toBeInstanceOf(IntegrationError);
  });
});
