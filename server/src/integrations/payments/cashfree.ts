import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '../../utils/env';
import { IntegrationError } from '../../utils/errors';
import { logger } from '../../utils/logger';
import { decimalRupeesToPaise, paiseToDecimalRupees } from '../../utils/money';
import type {
  GatewayEvent,
  GatewayOrderStatus,
  GatewayPaymentStatus,
  GatewayRefund,
  GatewayRefundStatus,
  PaymentGateway,
} from './port';

/**
 * Cashfree Payment Gateway (P4's sandbox adapter, #323; the planned provider after Razorpay, docs/adr/003). Its REST API takes decimal
 * rupees, keys an order by our own order id, and has no plain checkout URL: the browser's Cashfree JS SDK opens the
 * `payment_session_id` (the `sdk` session mode). Refused in production by utils/env until this adapter is completed (Razorpay is the interim provider).
 * Facts are from cashfree.com/docs (API version below), read 21 December 2026.
 */
export const CASHFREE_API_VERSION = '2026-01-01';
export const CASHFREE_SIGNATURE_HEADER = 'x-webhook-signature';
export const CASHFREE_TIMESTAMP_HEADER = 'x-webhook-timestamp';

const BASE_URL = {
  sandbox: 'https://sandbox.cashfree.com/pg',
  production: 'https://api.cashfree.com/pg',
} as const;

/** One call's deadline, and the attempts an idempotent read gets (a write is never repeated by the adapter). */
const TIMEOUT_MS = 10 * 1000;
const READ_ATTEMPTS = 3;
const READ_RETRY_BASE_MS = 250;

export interface CashfreeConfig {
  appId: string;
  secretKey: string;
  environment: 'sandbox' | 'production';
  /** Tests pass an emulator of the documented API; production code uses the global fetch. */
  fetch?: typeof fetch;
}

const integration = (operation: string, retryable: boolean, reason: string, cause?: unknown) =>
  new IntegrationError('cashfree', operation, retryable, {
    cause: cause ?? new Error(reason),
  });
/** An amount Cashfree sent that is not whole paise is the provider's fault, never a 500 of ours. */
const toPaise = (operation: string, rupees: number) => {
  try {
    return decimalRupeesToPaise(rupees);
  } catch (err) {
    throw integration(operation, false, 'amount is not a whole number of paise', err);
  }
};
/** The provider refused or does not know the id: a retry would get the same answer. */
const refused = (operation: string, reason: string) => integration(operation, false, reason);

/** Cashfree's order and refund ids allow letters, digits, `-` and `_`; a refund id is at most 40, so ours loses its dashes. */
const cfRefundId = (refundId: string) => refundId.replaceAll('-', '');
/** Our refund id back from Cashfree's: the 32 hex digits regrouped as the uuid they came from. */
function ourRefundId(cf: string): string {
  if (!/^[0-9a-f]{32}$/i.test(cf)) return cf;
  return `${cf.slice(0, 8)}-${cf.slice(8, 12)}-${cf.slice(12, 16)}-${cf.slice(16, 20)}-${cf.slice(20)}`;
}
/** The last ten digits of a phone number: Cashfree's customer_phone is ten characters. */
const tenDigits = (phone: string) => phone.replace(/\D/g, '').slice(-10);

const ORDER_STATUS: Record<string, GatewayPaymentStatus> = {
  ACTIVE: 'PENDING',
  TERMINATION_REQUESTED: 'PENDING',
  PAID: 'PAID',
  EXPIRED: 'FAILED',
  TERMINATED: 'FAILED',
};
const PAYMENT_STATUS: Record<string, GatewayPaymentStatus> = {
  SUCCESS: 'PAID',
  FAILED: 'FAILED',
  USER_DROPPED: 'FAILED',
  CANCELLED: 'FAILED',
  VOID: 'FAILED',
  NOT_ATTEMPTED: 'PENDING',
  PENDING: 'PENDING',
};
const REFUND_STATUS: Record<string, GatewayRefundStatus> = {
  SUCCESS: 'PROCESSED',
  CANCELLED: 'FAILED',
  REJECTED: 'FAILED',
  PENDING: 'PENDING',
  PENDING_APPROVAL: 'PENDING',
  ONHOLD: 'PENDING',
};

const orderSchema = z.object({
  order_id: z.string(),
  order_amount: z.number(),
  order_status: z.string(),
  payment_session_id: z.string().nullish(),
});
const paymentsSchema = z.array(
  z.object({ payment_status: z.string(), payment_group: z.string().nullish() }),
);
const refundSchema = z.object({
  refund_id: z.string(),
  cf_refund_id: z.union([z.string(), z.number()]),
  refund_amount: z.number(),
  refund_status: z.string(),
});
const webhookSchema = z.object({
  data: z.object({
    order: z.object({ order_id: z.string() }).optional(),
    payment: z
      .object({ cf_payment_id: z.union([z.string(), z.number()]), payment_status: z.string() })
      .optional(),
    refund: z
      .object({
        cf_refund_id: z.union([z.string(), z.number()]),
        refund_id: z.string(),
        order_id: z.string(),
        refund_status: z.string(),
      })
      .optional(),
  }),
});

/** The keys from the environment; null when they are not set (a payment of a provider since switched off). */
export function cashfreeConfigFromEnv(): CashfreeConfig | null {
  if (!env.CASHFREE_APP_ID || !env.CASHFREE_SECRET_KEY) return null;
  return {
    appId: env.CASHFREE_APP_ID,
    secretKey: env.CASHFREE_SECRET_KEY,
    environment: env.CASHFREE_ENV,
  };
}

/** Cashfree's webhook signature: Base64 of HMAC-SHA256 over the timestamp header followed by the raw body. */
export function signCashfreeWebhook(
  secretKey: string,
  timestamp: string,
  rawBody: string | Buffer,
) {
  return createHmac('sha256', secretKey).update(timestamp).update(rawBody).digest('base64');
}

export function cashfreeGateway(config: CashfreeConfig): PaymentGateway {
  const base = BASE_URL[config.environment];
  const fetcher = config.fetch ?? fetch;

  /** One request; `idempotent` reads are retried on a transport failure, a 429 or a 5xx. Never logs a body. */
  async function call(
    operation: string,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    const attempts = method === 'GET' ? READ_ATTEMPTS : 1;
    let last: IntegrationError | null = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (attempt > 1) await new Promise((r) => setTimeout(r, READ_RETRY_BASE_MS * attempt));
      const started = Date.now();
      try {
        const res = await fetcher(`${base}${path}`, {
          method,
          headers: {
            'x-client-id': config.appId,
            'x-client-secret': config.secretKey,
            'x-api-version': CASHFREE_API_VERSION,
            Accept: 'application/json',
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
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
          { provider: 'cashfree', operation, status: res.status, ms: Date.now() - started },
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

  const toRefund = (
    operation: string,
    refundId: string,
    r: z.infer<typeof refundSchema>,
  ): GatewayRefund => ({
    refundId,
    gatewayRefundId: String(r.cf_refund_id),
    status: REFUND_STATUS[r.refund_status] ?? 'PENDING',
    amountPaise: toPaise(operation, r.refund_amount),
  });

  async function getRefund(gatewayOrderId: string, refundId: string) {
    const res = await call(
      'getRefund',
      'GET',
      `/orders/${encodeURIComponent(gatewayOrderId)}/refunds/${cfRefundId(refundId)}`,
    );
    if (res.status === 404) return null;
    return toRefund('getRefund', refundId, expectOk('getRefund', res, refundSchema));
  }

  return {
    provider: 'cashfree',

    // Razorpay is the provider (21 Dec); Cashfree is kept dark. Its report (POST /pg/settlement/recon) is mapped when
    // Cashfree comes back, against its sandbox, rather than guessed now: the nightly match then fails loudly instead.
    async listSettlements() {
      throw refused(
        'listSettlements',
        'the Cashfree settlement report is not built (Razorpay is the provider)',
      );
    },

    async createOrder({ orderId, amountPaise, customer, returnUrl, notifyUrl, expiresAt }) {
      if (!customer.phone) throw refused('createOrder', 'Cashfree needs the customer phone');
      const res = await call('createOrder', 'POST', '/orders', {
        order_id: orderId,
        order_amount: paiseToDecimalRupees(amountPaise),
        order_currency: 'INR',
        customer_details: {
          customer_id: customer.id.replaceAll('-', ''),
          customer_phone: tenDigits(customer.phone),
          ...(customer.name && { customer_name: customer.name }),
        },
        order_meta: { return_url: returnUrl, notify_url: notifyUrl },
        order_expiry_time: expiresAt.toISOString(),
      });
      // Our order id is Cashfree's: a retried create is a 409, and the first order is read back.
      const order =
        res.status === 409
          ? await readOrder(orderId, 'createOrder')
          : expectOk('createOrder', res, orderSchema);
      // A provider never charges a retry a different amount: an amount that moved is a bug on our side, loudly.
      if (toPaise('createOrder', order.order_amount) !== amountPaise)
        throw refused('createOrder', 'amount differs from the first create');
      if (!order.payment_session_id) throw refused('createOrder', 'no payment session');
      return {
        gatewayOrderId: order.order_id,
        session: {
          mode: 'sdk',
          provider: 'cashfree',
          sessionId: order.payment_session_id,
          environment: config.environment,
        },
      };
    },

    async getOrderStatus(gatewayOrderId): Promise<GatewayOrderStatus> {
      const order = await readOrder(gatewayOrderId, 'getOrderStatus');
      const status = ORDER_STATUS[order.order_status] ?? 'PENDING';
      let method = 'none';
      if (status === 'PAID') {
        const res = await call(
          'getOrderStatus',
          'GET',
          `/orders/${encodeURIComponent(gatewayOrderId)}/payments`,
        );
        const paid = expectOk('getOrderStatus', res, paymentsSchema).find(
          (p) => p.payment_status === 'SUCCESS',
        );
        method = paid?.payment_group ?? 'unknown';
      }
      return {
        gatewayOrderId,
        status,
        amountPaise: toPaise('getOrderStatus', order.order_amount),
        method,
      };
    },

    verifyWebhook(rawBody, headers): GatewayEvent | null {
      const signature = headers[CASHFREE_SIGNATURE_HEADER];
      const timestamp = headers[CASHFREE_TIMESTAMP_HEADER];
      if (typeof signature !== 'string' || typeof timestamp !== 'string') return null;
      const expected = Buffer.from(signCashfreeWebhook(config.secretKey, timestamp, rawBody));
      const actual = Buffer.from(signature);
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
      let parsed;
      try {
        parsed = webhookSchema.safeParse(JSON.parse(rawBody.toString('utf8')));
      } catch {
        return null;
      }
      if (!parsed.success) return null;
      const { order, payment, refund } = parsed.data.data;
      // Cashfree sends no delivery id: an attempt's id with its state is one event, kept once by the inbox.
      if (payment && order)
        return {
          kind: 'payment',
          eventId: `payment:${payment.cf_payment_id}:${payment.payment_status}`,
          gatewayOrderId: order.order_id,
          status: PAYMENT_STATUS[payment.payment_status] ?? 'PENDING',
        };
      if (refund)
        return {
          kind: 'refund',
          eventId: `refund:${refund.cf_refund_id}:${refund.refund_status}`,
          gatewayOrderId: refund.order_id,
          refundId: ourRefundId(refund.refund_id),
          status: REFUND_STATUS[refund.refund_status] ?? 'PENDING',
        };
      return null;
    },

    async refund({ gatewayOrderId, refundId, amountPaise, note }) {
      const res = await call(
        'refund',
        'POST',
        `/orders/${encodeURIComponent(gatewayOrderId)}/refunds`,
        {
          refund_amount: paiseToDecimalRupees(amountPaise),
          refund_id: cfRefundId(refundId),
          // 3 to 100 characters.
          refund_note: note.slice(0, 100).padEnd(3, '.'),
        },
      );
      if (res.status === 409) {
        // Already asked for under our id: the first refund, unless the amount moved (a bug on our side).
        const first = await getRefund(gatewayOrderId, refundId);
        if (!first || first.amountPaise !== amountPaise)
          throw refused('refund', 'refund id reused for a different refund');
        return first;
      }
      return toRefund('refund', refundId, expectOk('refund', res, refundSchema));
    },

    getRefund,
  };
}
