import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '../../utils/env';
import { IntegrationError } from '../../utils/errors';
import { logger } from '../../utils/logger';
import { asDatabaseUnavailable, raisedByDatabase, supabaseAdmin } from '../../utils/supabase';
import type {
  GatewayEvent,
  GatewayPaymentStatus,
  GatewayRefund,
  PaymentGateway,
  SettlementItem,
} from './port';

export const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

/** How long the fake keeps an order (purge_fake_gateway_orders): the furthest back a refund's payment can lie. */
const FAKE_KEEP_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The provider refused or does not know the id: a retry would get the same answer. */
const refused = (operation: string, reason: string) =>
  new IntegrationError('fake', operation, false, { cause: new Error(reason) });

/** The fake's webhook signature: HMAC-SHA256 of the raw body, hex. Throws when no secret is set (staging unset). */
export function signFakeWebhook(rawBody: string | Buffer): string {
  const key = env.FAKE_GATEWAY_SECRET;
  if (!key) throw refused('sign', 'FAKE_GATEWAY_SECRET is not set');
  return createHmac('sha256', key).update(rawBody).digest('hex');
}

const eventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('payment'),
    eventId: z.uuid(),
    gatewayOrderId: z.uuid(),
    status: z.enum(['PENDING', 'PAID', 'FAILED']),
  }),
  z.object({
    kind: z.literal('refund'),
    eventId: z.uuid(),
    gatewayOrderId: z.uuid(),
    refundId: z.string().min(1).max(100),
    status: z.enum(['PENDING', 'PROCESSED', 'FAILED']),
  }),
]);

function verifyFakeWebhook(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
): GatewayEvent | null {
  const key = env.FAKE_GATEWAY_SECRET;
  const given = headers[FAKE_SIGNATURE_HEADER];
  if (!key || typeof given !== 'string') return null;
  const expected = Buffer.from(signFakeWebhook(rawBody), 'hex');
  const actual = Buffer.from(given, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const parsed = eventSchema.safeParse(JSON.parse(rawBody.toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function findOrder(gatewayOrderId: string, operation: string) {
  const { data } = await supabaseAdmin
    .from('fake_gateway_orders')
    .select('amount_paise, status, refunds')
    .eq('id', gatewayOrderId)
    .maybeSingle()
    .throwOnError();
  if (!data) throw refused(operation, 'unknown gateway order');
  return data;
}

/**
 * What the payment page's buttons (and tests) do: the customer paid, failed or walked away. A paid order stays paid,
 * as at a real provider. Like a provider, the fake then posts its signed webhook to the order's notify URL (P5 PR 10),
 * without waiting for it: the browser's return confirms the payment too, and the reconciler catches one that is lost.
 * Returns where the browser goes next; null for an id the fake never issued.
 */
export async function setFakeOutcome(
  gatewayOrderId: string,
  status: GatewayPaymentStatus,
): Promise<{ returnUrl: string } | null> {
  const { data: order } = await supabaseAdmin
    .from('fake_gateway_orders')
    .select('status, return_url, notify_url')
    .eq('id', gatewayOrderId)
    .maybeSingle()
    .throwOnError();
  if (!order) return null;
  if (order.status !== 'PAID') {
    await supabaseAdmin
      .from('fake_gateway_orders')
      .update({ status })
      .eq('id', gatewayOrderId)
      .neq('status', 'PAID')
      .throwOnError();
    if (status !== 'PENDING')
      void postFakeWebhook(order.notify_url, {
        kind: 'payment',
        eventId: randomUUID(),
        gatewayOrderId,
        status,
      });
  }
  return { returnUrl: order.return_url };
}

/** One signed delivery, as a provider makes it. A failure is only logged: nothing here is the truth about a payment. */
async function postFakeWebhook(notifyUrl: string, event: GatewayEvent): Promise<void> {
  try {
    const body = JSON.stringify(event);
    const res = await fetch(notifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [FAKE_SIGNATURE_HEADER]: signFakeWebhook(body),
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) logger.warn({ status: res.status, kind: event.kind }, 'Fake webhook refused');
  } catch (err) {
    logger.warn({ err, kind: event.kind }, 'Fake webhook not delivered');
  }
}

/** The page's view of one order; null for an id the fake never issued. */
export async function fakeOrderForPage(
  gatewayOrderId: string,
): Promise<{ amountPaise: number; status: GatewayPaymentStatus } | null> {
  const { data } = await supabaseAdmin
    .from('fake_gateway_orders')
    .select('amount_paise, status')
    .eq('id', gatewayOrderId)
    .maybeSingle()
    .throwOnError();
  return data && { amountPaise: data.amount_paise, status: data.status as GatewayPaymentStatus };
}

function refundOf(gatewayOrderId: string, refundId: string, value: unknown): GatewayRefund {
  const refund = value as { amountPaise: number; status: GatewayRefund['status'] };
  // The fake keeps refunds under our id; its own reference is that id within its order.
  return {
    refundId,
    gatewayRefundId: `fake_rf_${gatewayOrderId.slice(0, 8)}_${refundId}`,
    amountPaise: refund.amountPaise,
    status: refund.status,
  };
}

/** The Data API's row cap (supabase/config.toml [api] max_rows). */
export const FAKE_SETTLEMENT_PAGE = 1000;

/**
 * The fake's settlement report: every paid order with `paid_at` in the range (its fee is `fee_paise`, 0 unless a test
 * sets one) and every refund with `processedAt` in it. Tests inject mismatches by editing `fake_gateway_orders`.
 */
async function listFakeSettlements({
  from,
  to,
}: {
  from: Date;
  to: Date;
}): Promise<SettlementItem[]> {
  // Paged by id: the Data API returns at most a thousand rows a request.
  const data = [];
  for (let after = '00000000-0000-0000-0000-000000000000'; ;) {
    const { data: page } = await supabaseAdmin
      .from('fake_gateway_orders')
      .select('id, amount_paise, fee_paise, paid_at, refunds')
      .eq('status', 'PAID')
      .gte('paid_at', new Date(from.getTime() - FAKE_KEEP_DAYS * DAY_MS).toISOString())
      .lt('paid_at', to.toISOString())
      .gt('id', after)
      .order('id')
      .limit(FAKE_SETTLEMENT_PAGE)
      .throwOnError();
    data.push(...page);
    const last = page.at(-1);
    if (!last || page.length < FAKE_SETTLEMENT_PAGE) break;
    after = last.id;
  }
  const within = (iso: string | null | undefined): iso is string =>
    !!iso && Date.parse(iso) >= from.getTime() && Date.parse(iso) < to.getTime();
  const items: SettlementItem[] = [];
  for (const order of data) {
    if (within(order.paid_at))
      items.push({
        kind: 'PAYMENT',
        gatewayOrderId: order.id,
        amountPaise: order.amount_paise,
        feePaise: order.fee_paise,
        settledAt: order.paid_at,
      });
    const refunds = order.refunds as Record<string, { amountPaise: number; processedAt?: string }>;
    for (const [refundId, refund] of Object.entries(refunds))
      if (within(refund.processedAt))
        items.push({
          kind: 'REFUND',
          gatewayOrderId: order.id,
          refundId,
          amountPaise: refund.amountPaise,
          feePaise: 0,
          settledAt: refund.processedAt,
        });
  }
  return items;
}

/**
 * A provider of our own for local, CI and staging (P5.1): it keeps its orders in `fake_gateway_orders`, because the
 * API, the worker and the reconciler are separate processes, and its payment page is served by the API itself
 * (`routes/fakeGateway.routes.ts`). Refused in production by utils/env.
 */
export function fakeGateway(): PaymentGateway {
  const gateway: PaymentGateway = {
    provider: 'fake',

    async createOrder({ orderId, amountPaise, returnUrl, notifyUrl, expiresAt }) {
      // Idempotent on our order id, as a provider's receipt or order reference is: a retry returns the first order.
      await supabaseAdmin
        .from('fake_gateway_orders')
        .upsert(
          {
            order_id: orderId,
            amount_paise: amountPaise,
            return_url: returnUrl,
            notify_url: notifyUrl,
            expires_at: expiresAt.toISOString(),
          },
          { onConflict: 'order_id', ignoreDuplicates: true },
        )
        .throwOnError();
      const { data } = await supabaseAdmin
        .from('fake_gateway_orders')
        .select('id, amount_paise')
        .eq('order_id', orderId)
        .single()
        .throwOnError();
      // A provider never charges a retry a different amount: an amount that moved is a bug on our side, loudly.
      if (data.amount_paise !== amountPaise)
        throw refused('createOrder', 'amount differs from the first create');
      // Same origin as the app: /api is proxied to the API in every environment.
      return {
        gatewayOrderId: data.id,
        session: { mode: 'redirect', url: `/api/fake-gateway/${data.id}` },
      };
    },

    async getOrderStatus(gatewayOrderId) {
      const order = await findOrder(gatewayOrderId, 'getOrderStatus');
      return {
        gatewayOrderId,
        status: order.status as GatewayPaymentStatus,
        amountPaise: order.amount_paise,
        method: 'test',
      };
    },

    verifyWebhook: verifyFakeWebhook,

    async refund({ gatewayOrderId, refundId, amountPaise }) {
      try {
        const { data } = await supabaseAdmin
          .rpc('fake_gateway_refund', {
            p_id: gatewayOrderId,
            p_refund_id: refundId,
            p_amount_paise: amountPaise,
          })
          .throwOnError();
        return refundOf(gatewayOrderId, refundId, data);
      } catch (err) {
        if (raisedByDatabase(err, 'NOT_FOUND')) throw refused('refund', 'unknown gateway order');
        if (raisedByDatabase(err, 'FAKE_REFUND_REFUSED')) throw refused('refund', 'refund refused');
        throw err;
      }
    },

    async getRefund(gatewayOrderId, refundId) {
      const order = await findOrder(gatewayOrderId, 'getRefund');
      const refund = (order.refunds as Record<string, unknown>)[refundId];
      return refund ? refundOf(gatewayOrderId, refundId, refund) : null;
    },

    listSettlements: listFakeSettlements,
  };
  // The port promises an IntegrationError when the provider is unreachable; for the fake that is the database. The job
  // runner retries only a retryable one, so a raw transport failure would dead-letter a refund outside a request.
  const reachable =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        return await call(...args);
      } catch (err) {
        throw asDatabaseUnavailable(err) ?? err;
      }
    };
  return {
    ...gateway,
    createOrder: reachable(gateway.createOrder),
    getOrderStatus: reachable(gateway.getOrderStatus),
    refund: reachable(gateway.refund),
    getRefund: reachable(gateway.getRefund),
    listSettlements: reachable(gateway.listSettlements),
  };
}
