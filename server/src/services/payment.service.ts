import type { Logger } from 'pino';
import { gatewayFor } from '../integrations/payments';
import {
  isPaymentProvider,
  type GatewayEvent,
  type GatewayPaymentStatus,
  type GatewayRefund,
  type PaymentGateway,
} from '../integrations/payments/port';
import type { RequestContext } from '../types/auth';
import { env } from '../utils/env';
import { InvariantError, RetryableError } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { isEnabled } from './flags.service';
import { invalidateStoreEta } from './eta.service';
import { invalidateMenus } from './menu.service';
import { paidOrderEtaMinutes } from './orderPlacement.service';
import { invalidateStoreDisplay } from './pickup.service';

/** Who confirms a payment: the customer back from the payment page, or the worker (a webhook, the reconciler). */
export interface PaymentContext {
  actor: RequestContext['actor'] | { type: 'SYSTEM' | 'RECONCILER' };
  requestId: string | null;
}

export const SYSTEM_CONTEXT: PaymentContext = { actor: { type: 'SYSTEM' }, requestId: null };

/**
 * How many times the refund job tries one refund before an operator takes over (MANUAL_REVIEW). The q_payments
 * handler's maxAttempts is this number, so the last delivery is the one that gives up (jobs/payments.ts).
 */
export const REFUND_MAX_ATTEMPTS = 8;

/** A payment's provider as an adapter: the one it was made with, never the current default. */
export function gatewayOf(provider: string): PaymentGateway {
  if (!isPaymentProvider(provider))
    throw new InvariantError(`payment provider ${provider} has no adapter`);
  return gatewayFor(provider);
}

/**
 * Payments off (flag `pay_at_counter`, docs/PAYMENTS.md "Paying at the counter"): the store's orders skip online payment
 * and are paid at the counter. Never on production, whatever the flag says: real money never skips its payment there.
 */
export async function paysAtCounter(storeId: string): Promise<boolean> {
  return env.APP_ENV !== 'production' && (await isEnabled('pay_at_counter', { storeId }));
}

/**
 * Places a checkout that waits for payment with none, to be paid at the counter (place_counter_order): as confirm_payment
 * places a paid order, with the same acceptance and promise, and no payment or journal entry.
 */
export async function placeCounterOrder(
  orderId: string,
  storeId: string,
  ctx: PaymentContext,
): Promise<void> {
  try {
    await supabaseAdmin
      .rpc('place_counter_order', {
        p_order_id: orderId,
        p_acceptance_enabled: await isEnabled('acceptance_flow', { storeId }),
        p_promised_minutes: await paidOrderEtaMinutes(orderId, storeId),
        p_actor: ctx.actor,
        p_request_id: ctx.requestId ?? undefined,
      })
      .throwOnError();
  } finally {
    // The placed order joins the queue the wait counts, as a paid one does.
    invalidateStoreEta(storeId);
    invalidateStoreDisplay(storeId);
  }
}

/**
 * Confirms an order's payment from what its own provider says, server to server (the browser's return is never
 * trusted): PAID → confirm_payment, FAILED → mark_payment_failed, PENDING → nothing yet. The confirm route, the webhook
 * handler and the reconciler all come here, and confirm_payment changes nothing the second time, so a duplicate or
 * late signal is harmless. Returns what the provider said; null when the order has no payment to ask about.
 */
export async function confirmPaidOrder(
  orderId: string,
  ctx: PaymentContext,
): Promise<GatewayPaymentStatus | null> {
  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select('provider, gateway_order_id, state, order:orders!inner (store_id)')
    .eq('order_id', orderId)
    .maybeSingle()
    .throwOnError();
  if (!payment) return null;
  // Confirmed already: nothing to ask the provider.
  if (['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(payment.state)) return 'PAID';

  const status = await gatewayOf(payment.provider).getOrderStatus(payment.gateway_order_id);
  if (status.status === 'FAILED') {
    await supabaseAdmin
      .rpc('mark_payment_failed', {
        p_order_id: orderId,
        p_gateway_order_id: payment.gateway_order_id,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId ?? undefined,
      })
      .throwOnError();
    return 'FAILED';
  }
  if (status.status !== 'PAID') return 'PENDING';

  const storeId = payment.order.store_id;
  try {
    await supabaseAdmin
      .rpc('confirm_payment', {
        p_order_id: orderId,
        p_provider: payment.provider,
        p_gateway_order_id: payment.gateway_order_id,
        p_amount_paise: status.amountPaise,
        p_method: status.method,
        p_paid_at: new Date().toISOString(),
        // With the flag off every paid order is PLACED; on, the store's acceptance mode decides (P5.5).
        p_acceptance_enabled: await isEnabled('acceptance_flow', { storeId }),
        p_promised_minutes: await paidOrderEtaMinutes(orderId, storeId),
        p_actor: ctx.actor,
        p_request_id: ctx.requestId ?? undefined,
      })
      .throwOnError();
  } catch (err) {
    // Never an order for money other than its total: a bug on our side or the provider's, for a person to look at.
    if (raisedByDatabase(err, 'PAYMENT_AMOUNT_MISMATCH'))
      throw new InvariantError(`payment for order ${orderId} does not match its total`);
    throw err;
  } finally {
    // A late payment may have taken stock again; a paid order joins the queue the wait counts and may be ready soon.
    invalidateMenus(storeId);
    invalidateStoreEta(storeId);
    invalidateStoreDisplay(storeId);
  }
  return 'PAID';
}

/**
 * Carries out one requested refund (the q_payments consumer, on refund.requested). The provider is asked for the
 * refund by our id first and asked to create it only if it has none, so a retried job never refunds twice. PROCESSED
 * marks it; PENDING leaves it PROCESSING for the provider's webhook or the reconciler; a failure is retried with
 * backoff (RetryableError), and the last attempt leaves it MANUAL_REVIEW with an error line.
 */
export async function processRefund(refundId: string, attempt: number, log: Logger): Promise<void> {
  const { data: refund } = await supabaseAdmin
    .from('refunds')
    .select('amount_paise, reason, payment:payments!inner (provider, gateway_order_id)')
    .eq('id', refundId)
    .maybeSingle()
    .throwOnError();
  // Refunds are never deleted, except by the demo reset (local and staging), whose queued jobs outlive the rows.
  if (!refund) {
    log.warn({ refundId }, 'Refund job for a refund that no longer exists');
    return;
  }
  const { data: state } = await supabaseAdmin
    .rpc('begin_refund_attempt', { p_refund_id: refundId })
    .throwOnError();
  // Processed already (a repeated job, or a webhook first), or given up: nothing to do.
  if (state !== 'PROCESSING') return;

  const gateway = gatewayOf(refund.payment.provider);
  const gatewayOrderId = refund.payment.gateway_order_id;
  let result: GatewayRefund;
  try {
    result =
      (await gateway.getRefund(gatewayOrderId, refundId)) ??
      (await gateway.refund({
        gatewayOrderId,
        refundId,
        amountPaise: refund.amount_paise,
        note: 'KhaNha order refund',
      }));
    if (result.status === 'FAILED') throw new Error('the provider failed the refund');
  } catch (err) {
    const giveUp = attempt >= REFUND_MAX_ATTEMPTS;
    await supabaseAdmin
      .rpc('mark_refund_retry', {
        p_refund_id: refundId,
        p_error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        p_give_up: giveUp,
      })
      .throwOnError();
    if (giveUp) {
      // The money is still owed (REFUNDS_PAYABLE): a person refunds it by hand or retries it.
      log.error({ err, refundId, attempts: attempt }, 'Refund needs manual review');
      return;
    }
    throw new RetryableError('refund attempt failed', { cause: err });
  }
  if (
    result.status === 'PROCESSED' &&
    (await markRefundProcessed(refundId, result.gatewayRefundId))
  )
    log.info(
      { refundId, reason: refund.reason, amountPaise: refund.amount_paise },
      'Refund processed',
    );
}

/** true when it was marked now; false for a repeat, or for a refund id that is not ours (a webhook's). */
export async function markRefundProcessed(
  refundId: string,
  gatewayRefundId: string,
  // The worker and the webhook leave it out (SYSTEM, the function's default); the reconciler passes its own.
  ctx?: PaymentContext,
): Promise<boolean> {
  try {
    const { data: changed } = await supabaseAdmin
      .rpc('mark_refund_processed', {
        p_refund_id: refundId,
        p_gateway_refund_id: gatewayRefundId,
        ...(ctx && { p_actor: ctx.actor, p_request_id: ctx.requestId ?? undefined }),
      })
      .throwOnError();
    return changed;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) return false;
    throw err;
  }
}

/** true when it was moved to MANUAL_REVIEW now; false when it was settled already, or is not ours. */
async function giveUpRefund(refundId: string): Promise<boolean> {
  const { data: before } = await supabaseAdmin
    .from('refunds')
    .select('state')
    .eq('id', refundId)
    .maybeSingle()
    .throwOnError();
  if (!before || before.state === 'PROCESSED' || before.state === 'MANUAL_REVIEW') return false;
  await supabaseAdmin
    .rpc('mark_refund_retry', {
      p_refund_id: refundId,
      p_error: 'the provider failed the refund after accepting it',
      p_give_up: true,
    })
    .throwOnError();
  return true;
}

/**
 * Keeps one verified webhook in the inbox and queues it for the worker (record_payment_event); false for a delivery
 * already kept (a provider's retry).
 */
export async function recordPaymentEvent(provider: string, event: GatewayEvent): Promise<boolean> {
  const { data: kept } = await supabaseAdmin
    .rpc('record_payment_event', {
      p_provider: provider,
      p_provider_event_id: event.eventId,
      p_kind: event.kind,
      p_gateway_order_id: event.gatewayOrderId,
      p_payload: event,
    })
    .throwOnError();
  return kept;
}

/**
 * Acts on one webhook the inbox kept (the q_payments consumer, on payment.webhook_received). A payment event confirms
 * through confirmPaidOrder, which asks the provider again rather than trusting the event; a refund event re-reads the
 * refund the same way. An event for a payment we do not know is recorded as UNKNOWN_ORDER and dropped. Handled once:
 * a repeat of a processed event does nothing.
 */
export async function handlePaymentEvent(eventId: string, log: Logger): Promise<void> {
  const { data: event } = await supabaseAdmin
    .from('payment_events')
    .select('provider, kind, gateway_order_id, payload, processed_at')
    .eq('id', eventId)
    .maybeSingle()
    .throwOnError();
  if (!event) throw new InvariantError(`payment event ${eventId} does not exist`);
  if (event.processed_at) return;

  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select('order_id')
    .eq('provider', event.provider)
    .eq('gateway_order_id', event.gateway_order_id)
    .maybeSingle()
    .throwOnError();

  let outcome = 'IGNORED';
  if (!payment) outcome = 'UNKNOWN_ORDER';
  else if (event.kind === 'payment') {
    const status = await confirmPaidOrder(payment.order_id, SYSTEM_CONTEXT);
    if (status) outcome = status === 'PAID' ? 'CONFIRMED' : status;
  } else {
    const { refundId } = event.payload as { refundId?: unknown };
    const refund =
      // Our refund ids are uuids; anything else is not one of ours.
      typeof refundId === 'string' && isUuid(refundId)
        ? await gatewayOf(event.provider).getRefund(event.gateway_order_id, refundId)
        : null;
    if (
      refund?.status === 'PROCESSED' &&
      (await markRefundProcessed(refund.refundId, refund.gatewayRefundId))
    )
      outcome = 'REFUND_PROCESSED';
    // Accepted as PENDING by the job, failed later: the provider keeps our id as failed, so a retry under it would
    // only read the failure back. An operator takes over, as after the job's last attempt; the money is still owed.
    if (refund?.status === 'FAILED' && (await giveUpRefund(refund.refundId))) {
      outcome = 'REFUND_FAILED';
      log.error({ refundId: refund.refundId }, 'Refund needs manual review');
    }
  }
  await supabaseAdmin
    .from('payment_events')
    .update({ processed_at: new Date().toISOString(), outcome })
    .eq('id', eventId)
    .throwOnError();
  log.info({ paymentEventId: eventId, provider: event.provider, outcome }, 'Payment event handled');
}
