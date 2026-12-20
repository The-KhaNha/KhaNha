import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { isUuid } from '../../src/utils/ids';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from './api';

/** What a placement answers: the checkout's refusal as it came, or `201 { order }` with the order paid and placed. */
export type PlacedResponse = Pick<Response, 'status' | 'body' | 'headers'>;

/** The version of the store's cancellation policy a customer agrees to now (0: the default, no row). */
export async function activePolicyVersion(storeId: unknown): Promise<number> {
  if (typeof storeId !== 'string' || !isUuid(storeId)) return 0;
  const { data } = await supabaseAdmin
    .from('cancellation_policies')
    .select('version')
    .eq('store_id', storeId.toLowerCase())
    .eq('is_active', true)
    .maybeSingle()
    .throwOnError();
  return data?.version ?? 0;
}

/**
 * Places a paid order the one way there is (P5.3): POST /api/checkout, the fake provider marks the payment paid (as its
 * page's Pay button does, without the webhook), then POST /api/orders/:id/payment/confirm. The body is a checkout's;
 * a missing `idempotencyKey`, `policyVersion` or `customerPhone` is filled in (a fresh key, the store's policy now, a phone). Any refusal from
 * the checkout comes back as it is, so a test of what checkout refuses reads the same as before.
 */
export async function placePaidOrder(
  headers: Record<string, string>,
  body: object,
  agent = api(),
): Promise<PlacedResponse> {
  const sent = {
    idempotencyKey: randomUUID(),
    policyVersion: await activePolicyVersion((body as { storeId?: unknown }).storeId),
    // Checkout requires the pickup phone (P15); a test about phones sends its own.
    customerPhone: '9876543210',
    ...body,
  };
  const checkout = await agent.post('/api/checkout').set(headers).send(sent);
  if (checkout.status !== 201) return checkout;
  const orderId = (checkout.body as { order: { id: string } }).order.id;
  await supabaseAdmin
    .from('fake_gateway_orders')
    .update({ status: 'PAID' })
    .eq('order_id', orderId)
    .throwOnError();
  const confirmed = await agent.post(`/api/orders/${orderId}/payment/confirm`).set(headers).send();
  if (confirmed.status !== 200) return confirmed;
  return { status: 201, body: confirmed.body, headers: confirmed.headers };
}

/**
 * `placePaidOrder` in supertest's shape, for the tests that placed through the retired POST /api/orders:
 * `paidOrderRequest().set(auth).send(body)`.
 */
export function paidOrderRequest(agent = api()) {
  const headers: Record<string, string> = {};
  const chain = {
    set(name: string | Record<string, string>, value?: string) {
      if (typeof name === 'string') headers[name] = value ?? '';
      else Object.assign(headers, name);
      return chain;
    },
    send(body: object = {}) {
      return placePaidOrder(headers, body, agent);
    },
  };
  return chain;
}

/** create_checkout's hold and policy arguments, for a test calling it straight: a 10-minute hold, the store's policy. */
export async function checkoutArgs(storeId: string) {
  const version = await activePolicyVersion(storeId);
  return { p_hold_seconds: 600, p_policy_version: version, p_policy_snapshot: { version } };
}

/**
 * Pays an order checked out at the RPC as the API would: attaches a fake payment for its total (attach_payment), then
 * confirm_payment. Returns the order's status afterwards.
 */
export async function payAtRpc(
  orderId: string,
  options: { promisedMinutes?: number; acceptance?: boolean; amountPaise?: number } = {},
): Promise<string> {
  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('total_paise')
    .eq('id', orderId)
    .single()
    .throwOnError();
  const gatewayOrderId = randomUUID();
  await supabaseAdmin
    .rpc('attach_payment', {
      p_order_id: orderId,
      p_provider: 'fake',
      p_gateway_order_id: gatewayOrderId,
      p_amount_paise: order.total_paise,
    })
    .throwOnError();
  const { data: status } = await supabaseAdmin
    .rpc('confirm_payment', {
      p_order_id: orderId,
      p_provider: 'fake',
      p_gateway_order_id: gatewayOrderId,
      p_amount_paise: options.amountPaise ?? order.total_paise,
      p_method: 'test',
      p_paid_at: new Date().toISOString(),
      p_acceptance_enabled: options.acceptance ?? false,
      ...(options.promisedMinutes === undefined
        ? {}
        : { p_promised_minutes: options.promisedMinutes }),
    })
    .throwOnError();
  return status;
}

/**
 * create_checkout's hold and policy arguments for a seeded store: every seeded store is on the default policy, version
 * 0 (a store with a policy of its own gets POLICY_CHANGED; use checkoutArgs for it).
 */
export const SEED_CHECKOUT_ARGS = {
  p_hold_seconds: 600,
  p_policy_version: 0,
  p_policy_snapshot: { version: 0 },
} as const;
