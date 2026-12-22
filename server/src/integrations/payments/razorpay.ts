import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '../../utils/env';
import { IntegrationError } from '../../utils/errors';
import { logger } from '../../utils/logger';
import type {
  GatewayEvent,
  GatewayOrderStatus,
  GatewayPaymentStatus,
  GatewayRefund,
  GatewayRefundStatus,
  PaymentGateway,
  SettlementItem,
} from './port';

/**
 * Razorpay Payment Gateway (P4 step 5, the test-mode spike; plans/P4_PAYMENT_SELECTION.md PR 04). Its REST API takes
 * paise, so nothing is converted. Its orders have no idempotency key: our order id is the order's `receipt`, which
 * Razorpay keeps unique, and a retried create reads the first order back by it. Checkout.js opens the order in a
 * popup (the `sdk` session mode). Test or live is the key itself: one base URL. Refused in production by utils/env
 * until G3. Facts are from razorpay.com/docs/api (orders, refunds, webhooks), read 21 December 2026.
 */
export const RAZORPAY_SIGNATURE_HEADER = 'x-razorpay-signature';
export const RAZORPAY_EVENT_ID_HEADER = 'x-razorpay-event-id';
/** Refunds' idempotency header: a repeat under one key makes one refund, a different body under it is a 409. */
export const RAZORPAY_REFUND_IDEMPOTENCY_HEADER = 'X-Refund-Idempotency';

const BASE_URL = 'https://api.razorpay.com/v1';

/** One call's deadline, and the attempts an idempotent read gets (a write is never repeated by the adapter). */
const TIMEOUT_MS = 10 * 1000;
const READ_ATTEMPTS = 3;
const READ_RETRY_BASE_MS = 250;
/** Fetch-all's largest page: one order's payments, or one payment's refunds, fit in it. */
const PAGE = 100;

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  /** Signs webhooks; set in the dashboard beside the webhook URL, apart from the API key. */
  webhookSecret: string;
  /** Tests pass an emulator of the documented API; production code uses the global fetch. */
  fetch?: typeof fetch;
}

const integration = (operation: string, retryable: boolean, reason: string, cause?: unknown) =>
  new IntegrationError('razorpay', operation, retryable, {
    cause: cause ?? new Error(reason),
  });
/** The provider refused or does not know the id: a retry would get the same answer. */
const refused = (operation: string, reason: string) => integration(operation, false, reason);

/** A Razorpay order is never failed: attempts fail, the customer may try again in the popup, and our hold ends it. */
const ORDER_STATUS: Record<string, GatewayPaymentStatus> = {
  created: 'PENDING',
  attempted: 'PENDING',
  paid: 'PAID',
};
/** For the webhook log only: payment.service reads the order's own status back before acting. */
const PAYMENT_STATUS: Record<string, GatewayPaymentStatus> = {
  captured: 'PAID',
  failed: 'FAILED',
};
const REFUND_STATUS: Record<string, GatewayRefundStatus> = {
  processed: 'PROCESSED',
  failed: 'FAILED',
  pending: 'PENDING',
};
/** The payments a refund is made against: captured, or captured and since refunded in part or whole. */
const REFUNDABLE = new Set(['captured', 'refunded']);
// Razorpay's refund carries only its creation time, and a normal refund is processed up to 5-7 working days later: each
// night's report lists the refunds made this long before its window, so one processed since is in the report on the day
// we recorded it processed (record_settlement assigns it there; review).
// ponytail: a fixed lookback; a refund processed later than this reads as MISSING_THEIRS for a person to clear.
export const RAZORPAY_REFUND_LOOKBACK_DAYS = 14;

const orderSchema = z.object({
  id: z.string(),
  amount: z.number().int(),
  status: z.string(),
  receipt: z.string().nullish(),
});
const collection = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) });
const paymentSchema = z.object({
  id: z.string(),
  status: z.string(),
  method: z.string().nullish(),
});
const refundSchema = z.object({
  id: z.string(),
  amount: z.number().int(),
  status: z.string(),
  receipt: z.string().nullish(),
});
// The report's rows: GET /payments and GET /refunds over a window (Razorpay test mode has no settlements to read, and
// these carry the same amounts and fee; checked live 22 December 2026).
const settledPaymentSchema = z.object({
  id: z.string(),
  order_id: z.string().nullish(),
  status: z.string(),
  amount: z.number().int(),
  // Razorpay's fee includes the GST on it (tax); null on a failed attempt.
  fee: z.number().int().nullish(),
  tax: z.number().int().nullish(),
  created_at: z.number().int(),
});
const settledRefundSchema = z.object({
  id: z.string(),
  payment_id: z.string(),
  amount: z.number().int(),
  status: z.string(),
  receipt: z.string().nullish(),
  created_at: z.number().int(),
});
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

const webhookSchema = z.object({
  event: z.string(),
  payload: z.object({
    payment: z
      .object({
        entity: z.object({ id: z.string(), order_id: z.string().nullish(), status: z.string() }),
      })
      .optional(),
    refund: z
      .object({
        entity: z.object({
          id: z.string(),
          status: z.string(),
          receipt: z.string().nullish(),
          notes: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).nullish(),
        }),
      })
      .optional(),
  }),
});

/** The keys from the environment; null when they are not set (a payment of a provider since switched off). */
export function razorpayConfigFromEnv(): RazorpayConfig | null {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET) return null;
  return {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
  };
}

/** Razorpay's webhook signature: hex HMAC-SHA256 of the raw body, keyed with the webhook secret. */
export function signRazorpayWebhook(webhookSecret: string, rawBody: string | Buffer) {
  return createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
}

export function razorpayGateway(config: RazorpayConfig): PaymentGateway {
  const fetcher = config.fetch ?? fetch;
  const auth = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')}`;

  /** One request; reads are retried on a transport failure, a 429 or a 5xx. Never logs a body. */
  async function call(
    operation: string,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; json: unknown }> {
    const attempts = method === 'GET' ? READ_ATTEMPTS : 1;
    let last: IntegrationError | null = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (attempt > 1) await new Promise((r) => setTimeout(r, READ_RETRY_BASE_MS * attempt));
      const started = Date.now();
      try {
        const res = await fetcher(`${BASE_URL}${path}`, {
          method,
          headers: {
            Authorization: auth,
            Accept: 'application/json',
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
            ...headers,
          },
          ...(body !== undefined && { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // Read inside the try: a body that breaks off mid-stream is a transport failure (retryable), not a bad shape.
        const text = await res.text();
        let json: unknown = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        logger.debug(
          { provider: 'razorpay', operation, status: res.status, ms: Date.now() - started },
          'Payment provider call',
        );
        if (res.status === 429 || res.status >= 500) {
          last = integration(operation, true, `HTTP ${res.status}`);
          continue;
        }
        return { status: res.status, json };
      } catch (err) {
        last = integration(operation, true, 'unreachable', err);
      }
    }
    throw last ?? integration(operation, true, 'unreachable');
  }

  /** A 2xx body of the given shape, or the IntegrationError a 4xx or a malformed body is. */
  function expectOk<T>(
    operation: string,
    res: { status: number; json: unknown },
    schema: z.ZodType<T>,
  ) {
    if (res.status < 200 || res.status > 299) throw refused(operation, `HTTP ${res.status}`);
    const parsed = schema.safeParse(res.json);
    if (!parsed.success) throw integration(operation, false, 'unexpected response shape');
    return parsed.data;
  }

  async function readOrder(gatewayOrderId: string, operation: string) {
    const res = await call(operation, 'GET', `/orders/${encodeURIComponent(gatewayOrderId)}`);
    return expectOk(operation, res, orderSchema);
  }

  async function orderPayments(gatewayOrderId: string, operation: string) {
    const res = await call(
      operation,
      'GET',
      `/orders/${encodeURIComponent(gatewayOrderId)}/payments?count=${PAGE}`,
    );
    return expectOk(operation, res, collection(paymentSchema)).items;
  }

  /** The payment a refund is made against; null before one is captured. */
  async function refundablePayment(gatewayOrderId: string, operation: string) {
    return (
      (await orderPayments(gatewayOrderId, operation)).find((p) => REFUNDABLE.has(p.status)) ?? null
    );
  }

  const toRefund = (refundId: string, r: z.infer<typeof refundSchema>): GatewayRefund => ({
    refundId,
    gatewayRefundId: r.id,
    status: REFUND_STATUS[r.status] ?? 'PENDING',
    amountPaise: r.amount,
  });

  /** Every row of one list over [from, to), PAGE at a time (Razorpay's largest count). */
  async function listAll<T extends { created_at: number }>(
    path: '/payments' | '/refunds',
    { from, to }: { from: Date; to: Date },
    schema: z.ZodType<T>,
  ): Promise<T[]> {
    // Razorpay's from and to are whole seconds, both inclusive.
    const window = `from=${Math.floor(from.getTime() / 1000)}&to=${Math.ceil(to.getTime() / 1000) - 1}`;
    const rows: T[] = [];
    for (let skip = 0; ; skip += PAGE) {
      const res = await call(
        'listSettlements',
        'GET',
        `${path}?${window}&count=${PAGE}&skip=${skip}`,
      );
      const { items } = expectOk('listSettlements', res, collection(schema));
      // The query is widened to whole seconds; the port's range is [from, to) exactly (review).
      rows.push(
        ...items.filter(
          (row) => row.created_at * 1000 >= from.getTime() && row.created_at * 1000 < to.getTime(),
        ),
      );
      if (items.length < PAGE) return rows;
    }
  }

  async function getRefund(gatewayOrderId: string, refundId: string) {
    const payment = await refundablePayment(gatewayOrderId, 'getRefund');
    if (!payment) return null;
    const res = await call(
      'getRefund',
      'GET',
      `/payments/${encodeURIComponent(payment.id)}/refunds?count=${PAGE}`,
    );
    // Our refund id is the refund's receipt, unique per payment.
    const found = expectOk('getRefund', res, collection(refundSchema)).items.find(
      (r) => r.receipt === refundId,
    );
    return found ? toRefund(refundId, found) : null;
  }

  return {
    provider: 'razorpay',

    // The report the nightly match reads: each captured payment of the window (its fee less the GST on it, which the
    // ledger adds back at GATEWAY_FEE_GST_BPS) and each processed refund of ours (its receipt is our refund id).
    async listSettlements(range): Promise<SettlementItem[]> {
      const [paid, refunds] = await Promise.all([
        listAll('/payments', range, settledPaymentSchema),
        listAll(
          '/refunds',
          {
            from: new Date(
              range.from.getTime() - RAZORPAY_REFUND_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
            ),
            to: range.to,
          },
          settledRefundSchema,
        ),
      ]);
      const orderOf = new Map(paid.map((p) => [p.id, p.order_id]));
      const items: SettlementItem[] = [];
      for (const p of paid)
        if (REFUNDABLE.has(p.status) && p.order_id)
          items.push({
            kind: 'PAYMENT',
            gatewayOrderId: p.order_id,
            amountPaise: p.amount,
            feePaise: (p.fee ?? 0) - (p.tax ?? 0),
            settledAt: iso(p.created_at),
          });
      for (const r of refunds) {
        if (r.status !== 'processed' || !r.receipt) continue;
        // A refund of a payment from before the window: its order is read from the payment itself.
        let gatewayOrderId = orderOf.get(r.payment_id);
        if (gatewayOrderId === undefined) {
          const res = await call(
            'listSettlements',
            'GET',
            `/payments/${encodeURIComponent(r.payment_id)}`,
          );
          gatewayOrderId = expectOk('listSettlements', res, settledPaymentSchema).order_id;
        }
        if (!gatewayOrderId) continue;
        items.push({
          kind: 'REFUND',
          gatewayOrderId,
          refundId: r.receipt,
          amountPaise: r.amount,
          feePaise: 0,
          settledAt: iso(r.created_at),
        });
      }
      return items;
    },

    async createOrder({ orderId, amountPaise, customer, returnUrl, gatewayOrderId }) {
      // Razorpay makes a new order for every create, a repeated receipt included (test mode, 22 December 2026), and
      // its receipt filter lags by seconds, so a retry is never matched by receipt: the checkout passes the order it
      // has already attached, which is read back by id (consistent), and only a checkout with none creates one.
      const order = gatewayOrderId
        ? await readOrder(gatewayOrderId, 'createOrder')
        : expectOk(
            'createOrder',
            await call('createOrder', 'POST', '/orders', {
              amount: amountPaise,
              currency: 'INR',
              // Ours, at most 40 characters (a uuid is 36): what the dashboard and a reconciliation match it by.
              receipt: orderId,
            }),
            orderSchema,
          );
      // A provider never charges a retry a different amount: an amount that moved is a bug on our side, loudly.
      if (order.amount !== amountPaise)
        throw refused('createOrder', 'amount differs from the first create');
      return {
        gatewayOrderId: order.id,
        // The popup closes on this page: paid or not, the order's page reads the outcome from our API.
        session: {
          mode: 'sdk',
          provider: 'razorpay',
          keyId: config.keyId,
          orderId: order.id,
          returnUrl,
          // Into the popup only (the browser's, as if typed), never the create above: Checkout then skips its
          // contact step. Digits and a leading + are what it accepts.
          prefill: {
            ...(customer.name && { name: customer.name }),
            ...(customer.phone && { contact: customer.phone.replace(/[^\d+]/g, '') }),
          },
        },
      };
    },

    async getOrderStatus(gatewayOrderId): Promise<GatewayOrderStatus> {
      const order = await readOrder(gatewayOrderId, 'getOrderStatus');
      const status = ORDER_STATUS[order.status] ?? 'PENDING';
      const method =
        status === 'PAID'
          ? ((await refundablePayment(gatewayOrderId, 'getOrderStatus'))?.method ?? 'unknown')
          : 'none';
      return { gatewayOrderId, status, amountPaise: order.amount, method };
    },

    verifyWebhook(rawBody, headers): GatewayEvent | null {
      const signature = headers[RAZORPAY_SIGNATURE_HEADER];
      const eventId = headers[RAZORPAY_EVENT_ID_HEADER];
      if (typeof signature !== 'string' || typeof eventId !== 'string' || !eventId) return null;
      const expected = Buffer.from(signRazorpayWebhook(config.webhookSecret, rawBody));
      const actual = Buffer.from(signature);
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
      let parsed;
      try {
        parsed = webhookSchema.safeParse(JSON.parse(rawBody.toString('utf8')));
      } catch {
        return null;
      }
      if (!parsed.success) return null;
      const { payment, refund } = parsed.data.payload;
      if (refund) {
        const notes = refund.entity.notes;
        const noted =
          notes && !Array.isArray(notes) && typeof notes.order_id === 'string'
            ? notes.order_id
            : null;
        // The order is noted on the refund when it is made; a refund event also carries its payment.
        const gatewayOrderId = noted ?? payment?.entity.order_id;
        if (!gatewayOrderId || !refund.entity.receipt) return null;
        return {
          kind: 'refund',
          eventId,
          gatewayOrderId,
          refundId: refund.entity.receipt,
          status: REFUND_STATUS[refund.entity.status] ?? 'PENDING',
        };
      }
      if (payment?.entity.order_id)
        return {
          kind: 'payment',
          eventId,
          gatewayOrderId: payment.entity.order_id,
          status: PAYMENT_STATUS[payment.entity.status] ?? 'PENDING',
        };
      return null;
    },

    async refund({ gatewayOrderId, refundId, amountPaise, note }) {
      const payment = await refundablePayment(gatewayOrderId, 'refund');
      if (!payment) throw refused('refund', 'no captured payment');
      const res = await call(
        'refund',
        'POST',
        `/payments/${encodeURIComponent(payment.id)}/refund`,
        {
          amount: amountPaise,
          speed: 'normal',
          receipt: refundId,
          notes: { order_id: gatewayOrderId, note: note.slice(0, 256) },
        },
        { [RAZORPAY_REFUND_IDEMPOTENCY_HEADER]: refundId },
      );
      if (res.status >= 200 && res.status <= 299)
        return toRefund(refundId, expectOk('refund', res, refundSchema));
      // Already asked for under our id (a duplicate receipt, or the idempotency key): the first refund, unless the
      // amount moved (a bug on our side). Any other refusal (more than was paid) is the provider's answer.
      const first = await getRefund(gatewayOrderId, refundId);
      if (!first) throw refused('refund', `HTTP ${res.status}`);
      if (first.amountPaise !== amountPaise)
        throw refused('refund', 'refund id reused for a different refund');
      return first;
    },

    getRefund,
  };
}
