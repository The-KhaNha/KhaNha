import { paymentGateway, takesRealMoney } from '../integrations/payments';
import type { CheckoutSession, PaymentGateway } from '../integrations/payments/port';
import { withCountryCode } from '../schemas/common';
import type { CreateCheckoutInput, QuoteInput } from '../schemas/order.schema';
import type { CancellationPolicyDto, CheckoutQuoteDto, OrderPreorderDto } from '../types/api';
import { POLICY_STAGES } from '../domain/cancellation';
import { preorderCancelSummary } from '../domain/preorder';
import { paiseToRupees } from '../utils/money';
import type { AuthUser, RequestContext } from '../types/auth';
import { env } from '../utils/env';
import {
  AppError,
  checkoutExpired,
  idempotencyKeyReused,
  notFound,
  paymentNotCompleted,
  paymentUnavailable,
  paymentsNotEnabled,
  policyChanged,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { logger } from '../utils/logger';
import { selectOrders, type OrderWithDetails } from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { saveFirstPhone } from './auth.service';
import { recordHandoffOrder } from './cartHandoff.service';
import { isEnabled } from './flags.service';
import { invalidateMenus } from './menu.service';
import {
  confirmPaidOrder,
  gatewayOf,
  paysAtCounter,
  placeCounterOrder,
  type PaymentContext,
} from './payment.service';
import {
  cartEta,
  placementError,
  priceOrder,
  readOrderInputs,
  requireVerifiedToOrder,
} from './orderPlacement.service';
import { storePolicy } from './policy.service';
import type { CartRun } from './preorder.service';
import { getStore } from './store.service';

const MINUTE_MS = 60 * 1000;

/** A checkout: its order, and where its customer pays (null when the order no longer waits for payment). */
interface Checkout {
  order: OrderWithDetails;
  payment: { provider: string; session: CheckoutSession; expiresAt: string } | null;
  /** The same key answered again (a retried request): the same checkout, a session for it again. */
  replayed: boolean;
}

/**
 * The checks and prices placing this cart would apply (store open, items on the menu, options, a price the customer
 * saw), with this cart's wait and the policy now. Takes no stock and writes nothing: stock is only settled when the
 * order is placed. An idempotency key is ignored (a quote is never a replay).
 */
export async function quoteCheckout(user: AuthUser, input: QuoteInput): Promise<CheckoutQuoteDto> {
  // No key (a quote is never a replay) and no profile read for a name the quote does not use.
  const reads = await readOrderInputs(user, {
    ...input,
    idempotencyKey: undefined,
    customerName: input.customerName ?? '',
  });
  if (reads.store.status !== 'ACTIVE') throw notFound('Store not found.');
  const { totalPaise, run } = await priceOrder(reads, input);
  const [etaMinutes, policy, payAtCounter] = await Promise.all([
    cartEta(reads, input),
    storePolicy(reads.store),
    paysAtCounter(reads.store.id),
  ]);
  if (!run)
    return {
      total: paiseToRupees(totalPaise),
      etaMinutes,
      cancellationPolicy: policy,
      preorder: null,
      payAtCounter,
    };
  // A pre-order's wait is until its pickup: an older client that shows only the ETA shows that.
  const untilPickup = Math.max(
    1,
    Math.ceil((run.run.pickupFrom.getTime() - reads.now.getTime()) / MINUTE_MS),
  );
  return {
    total: paiseToRupees(totalPaise),
    etaMinutes: { low: untilPickup, high: untilPickup },
    cancellationPolicy: preorderPolicy(policy, run, reads.store.timezone),
    preorder: preorderOf(run),
    payAtCounter,
  };
}

/**
 * The rule a pre-order is placed under (P7-B.5), as its snapshot keeps it: free to cancel until the run's cutoff, then
 * nothing, whatever the store's policy. The store's version is kept, so POLICY_CHANGED still means the store's policy
 * moved. Its rules refuse a customer's cancel for now: the cutoff rule is cancel_order's (P7-B PR 14b), which the
 * order_windows flag waits for.
 */
function preorderPolicy(
  policy: CancellationPolicyDto,
  run: CartRun,
  timeZone: string,
): CancellationPolicyDto {
  return {
    ...policy,
    summary: preorderCancelSummary(run.run.cutoffAt, timeZone),
    rules: POLICY_STAGES.map((stage) => ({ stage, customerMayCancel: false, refundPercent: 0 })),
  };
}

/** The run as it stands now: moved by staff since the cart was priced, its terms name the new cutoff. */
async function runNow(cart: CartRun): Promise<CartRun> {
  const { data } = await supabaseAdmin
    .from('order_window_runs')
    .select('cutoff_at, pickup_from, pickup_until')
    .eq('id', cart.run.id)
    .maybeSingle()
    .throwOnError();
  if (!data) return cart;
  return {
    ...cart,
    run: {
      ...cart.run,
      cutoffAt: new Date(data.cutoff_at),
      pickupFrom: new Date(data.pickup_from),
      pickupUntil: new Date(data.pickup_until),
    },
  };
}

function preorderOf({ window, run }: CartRun): OrderPreorderDto {
  return {
    runId: run.id,
    name: window.name,
    pickupFrom: run.pickupFrom.toISOString(),
    pickupUntil: run.pickupUntil.toISOString(),
  };
}

/**
 * POST /api/checkout (P5.3; docs/PAYMENTS.md "Checkout"). The order is checked and priced (readOrderInputs, priceOrder), then
 * create_checkout holds its stock as PENDING_PAYMENT under the policy version the customer agreed to. The provider's
 * order is made after that transaction has committed (never inside one: a slow provider would hold row locks), then
 * attach_payment records it. A provider that fails lets the checkout go (abandon_checkout releases its key, so the
 * retry starts afresh) and answers 503 PAYMENT_UNAVAILABLE; a process that dies in between leaves a hold that expires.
 */
export async function createCheckout(
  user: AuthUser,
  input: CreateCheckoutInput,
  ctx: RequestContext,
): Promise<Checkout> {
  // Payments off at this store (flag pay_at_counter, never on production): placed unpaid, no provider needed.
  const counter = await paysAtCounter(input.storeId);
  // Before any stock is held: with no provider (production until a merchant account is live), 409 PAYMENTS_NOT_ENABLED.
  const gateway = counter ? undefined : paymentGateway();
  const provider = () => gateway ?? paymentGateway();
  const reads = await readOrderInputs(user, input);
  const { existing, store, settings, customerName, modifiersOn } = reads;

  // A replay: the order this key checked out, and a session for it again while it still waits for payment, through the
  // provider its payment was made with (the default may have been switched since, as staging does between spikes).
  if (existing && existing.store_id === store.id && matchesRequest(existing, input)) {
    // A counter checkout whose placing failed after its hold: placed now, while the hold lasts.
    if (counter && existing.status === 'PENDING_PAYMENT' && !existing.payment)
      return { ...(await placeAtCounter(existing, ctx)), replayed: true };
    const own = () => (existing.payment ? gatewayOf(existing.payment.provider) : provider());
    return { ...(await pay(existing, own, user, ctx)), replayed: true };
  }
  // A store that is not trading is not there to the public; the same key for another order is never a replay.
  if (store.status !== 'ACTIVE') throw notFound('Store not found.');
  if (existing) throw idempotencyKeyReused(existing.id, existing.order_number);
  // Real money goes live one store at a time (P5.11): until its flag is on, a store's checkout is refused before
  // any stock is held, as with no provider at all. A replay above is an order already let through.
  if (takesRealMoney() && !(await isEnabled('real_payments', { storeId: store.id })))
    throw paymentsNotEnabled();
  await requireVerifiedToOrder(user, store.id, input.customerPhone);

  const { lines, run } = await priceOrder(reads, input);
  // The policy the customer is shown now (the site's maximum fee applied, or a pre-order's rule): the snapshot the
  // order keeps.
  const storeRule = await storePolicy(store);
  const policy = run ? preorderPolicy(storeRule, run, store.timezone) : storeRule;
  if (
    policy.version !== input.policyVersion ||
    (input.policySummary !== undefined && input.policySummary !== policy.summary)
  )
    throw policyChanged(policy);

  let orderId: string;
  try {
    ({ data: orderId } = await supabaseAdmin
      .rpc('create_checkout', {
        p_user_id: user.id,
        p_store_id: store.id,
        p_customer_name: customerName,
        p_customer_phone: input.customerPhone,
        p_note: input.note,
        p_lines: lines,
        p_hold_seconds: settings.hold_ttl_seconds,
        p_policy_version: policy.version,
        // A pre-order's terms carry the run times they were read for: create_checkout refuses them if the run moved.
        p_policy_snapshot: run
          ? {
              ...policy,
              runCutoffAt: run.run.cutoffAt.toISOString(),
              runPickupFrom: run.run.pickupFrom.toISOString(),
            }
          : { ...policy },
        p_idempotency_key: input.idempotencyKey,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
        p_modifiers_enabled: modifiersOn,
        // Typed `string` by the generator; null for an ordinary cart.
        p_window_run_id: (run?.run.id ?? null) as string,
        p_preorders_on: reads.preordersOn,
      })
      .throwOnError());
  } catch (err) {
    // Saved between the check above and the checkout's lock on the store: the customer sees the new policy, as a
    // pre-order's rule when the cart is one (the same conversion as the check above).
    if (raisedByDatabase(err, 'POLICY_CHANGED')) {
      const saved = await getStore(store.id);
      const fresh = await storePolicy(saved);
      throw policyChanged(run ? preorderPolicy(fresh, await runNow(run), saved.timezone) : fresh);
    }
    throw placementError(err, store);
  } finally {
    // Held or refused for stock, the cached menu's stock counts are out of date either way.
    invalidateMenus(store.id);
  }

  const order = await loadOrder(orderId);
  // Two requests with one key raced past the check above: create_checkout answered the second with the first's order,
  // which must be the order this request asked for.
  if (!matchesRequest(order, input, customerName))
    throw idempotencyKeyReused(order.id, order.order_number);
  // Only now, and after the provider accepted: a request refused above or by the provider must not leave its number on
  // the profile.
  const paying = counter ? await placeAtCounter(order, ctx) : await pay(order, provider, user, ctx);
  await saveFirstPhone(user, input.customerPhone, ctx);
  if (input.handoffId) await recordHandoffOrder(input.handoffId, order.id, store.id, logger);
  return { ...paying, replayed: false };
}

/** Payments off: the held checkout placed with no payment (to be paid at the counter), read back as the customer sees it. */
async function placeAtCounter(
  order: OrderWithDetails,
  ctx: RequestContext,
): Promise<Omit<Checkout, 'replayed'>> {
  if (new Date(order.hold_expires_at ?? 0).getTime() <= Date.now())
    throw checkoutExpired(order.id, order.order_number);
  await placeCounterOrder(order.id, order.store_id, ctx);
  return { order: await loadOrder(order.id), payment: null };
}

/**
 * The provider's order for a checkout, attached to it. The provider's create is idempotent on our order id and
 * attach_payment on the provider's order, so a replay or a race of two requests gets the one session.
 */
async function pay(
  order: OrderWithDetails,
  // Resolved only once a session is needed: a paid or expired order answers without its provider, whose keys may be
  // gone since (a spike's provider switched off).
  gatewayFor: () => PaymentGateway,
  user: AuthUser,
  ctx: RequestContext,
): Promise<Omit<Checkout, 'replayed'>> {
  if (order.status === 'ABANDONED') throw checkoutExpired(order.id, order.order_number);
  // Paid since (a replay after the payment went through): the order as it is, nothing left to pay.
  if (order.status !== 'PENDING_PAYMENT' || !order.hold_expires_at) return { order, payment: null };
  // Run out, but not yet swept (the sweep runs every minute): no session for it, or the sweep would abandon an order
  // that has a payment.
  if (new Date(order.hold_expires_at).getTime() <= Date.now())
    throw checkoutExpired(order.id, order.order_number);
  const gateway = gatewayFor();

  // The app and the API share one origin in every environment (/api is proxied), so both addresses are the app's.
  const origin = env.CLIENT_ORIGIN[0];
  let created: Awaited<ReturnType<PaymentGateway['createOrder']>>;
  try {
    created = await gateway.createOrder({
      orderId: order.id,
      amountPaise: order.total_paise,
      customer: {
        id: user.id,
        name: order.customer_name,
        ...(order.customer_phone && { phone: order.customer_phone }),
      },
      returnUrl: `${origin}/orders/${order.id}`,
      notifyUrl: `${origin}/api/webhooks/${gateway.provider}`,
      expiresAt: new Date(order.hold_expires_at),
      // A replay's attached provider order: a provider whose create is not idempotent (Razorpay) answers it again.
      ...(order.payment?.provider === gateway.provider && {
        gatewayOrderId: order.payment.gateway_order_id,
      }),
    });
  } catch (err) {
    // Let the checkout go so a retry with the same key starts afresh, unless another request with the key has attached
    // a payment meanwhile: then abandon_checkout leaves it, payable through that request's session.
    const { error: releaseFailed } = await supabaseAdmin.rpc('abandon_checkout', {
      p_order_id: order.id,
      p_reason: 'PAYMENT_FAILED',
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
      p_release_key: true,
    });
    if (!releaseFailed) invalidateMenus(order.store_id);
    // The provider's error is always the one logged; a release that failed too is logged with it (its hold expires).
    throw paymentUnavailable(
      releaseFailed
        ? new AggregateError(
            [err, releaseFailed],
            'payment provider failed; releasing the checkout failed too',
          )
        : err,
      { orderId: order.id, provider: gateway.provider },
    );
  }

  try {
    await supabaseAdmin
      .rpc('attach_payment', {
        p_order_id: order.id,
        p_provider: gateway.provider,
        p_gateway_order_id: created.gatewayOrderId,
        p_amount_paise: order.total_paise,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
  } catch (err) {
    // The hold ran out while the provider was asked: nothing to pay for any more.
    if (raisedByDatabase(err, 'CHECKOUT_EXPIRED'))
      throw checkoutExpired(order.id, order.order_number);
    // Another request with this key attached its own provider order first (a provider whose create is not idempotent
    // makes one per request): answer with that one, never with the order this request made, which nothing records.
    const winner = await loadOrder(order.id);
    if (
      winner.payment?.provider === gateway.provider &&
      winner.payment.gateway_order_id !== created.gatewayOrderId
    ) {
      created = await gateway.createOrder({
        orderId: order.id,
        amountPaise: order.total_paise,
        customer: {
          id: user.id,
          name: order.customer_name,
          // As the first create: Razorpay's popup is prefilled from it (review).
          ...(order.customer_phone && { phone: order.customer_phone }),
        },
        returnUrl: `${origin}/orders/${order.id}`,
        notifyUrl: `${origin}/api/webhooks/${gateway.provider}`,
        expiresAt: new Date(order.hold_expires_at),
        gatewayOrderId: winner.payment.gateway_order_id,
      });
    } else throw err;
  }

  // Abandoned by the customer, or its hold run out, while the provider was asked: no session for it. A recovered
  // session never passed attach_payment's expiry check (the attach conflict is raised first; review).
  const loaded = await loadOrder(order.id);
  const holdEnds = loaded.hold_expires_at ?? order.hold_expires_at;
  if (
    loaded.status === 'ABANDONED' ||
    (loaded.status === 'PENDING_PAYMENT' && new Date(holdEnds).getTime() <= Date.now())
  )
    throw checkoutExpired(loaded.id, loaded.order_number);
  return {
    order: loaded,
    payment: {
      provider: gateway.provider,
      session: created.session,
      expiresAt: new Date(holdEnds).toISOString(),
    },
  };
}

/**
 * POST /api/orders/:id/abandon: the customer lets their unpaid checkout go and its stock goes back. Only the
 * customer's own order (anyone else's is 404); one that is no longer waiting for payment is 409. A repeat answers the
 * order as it is. The idempotency key is kept: a retry of the same checkout must not start a second one.
 */
export async function abandonCheckout(
  user: AuthUser,
  id: string,
  ctx: RequestContext,
): Promise<{ order: OrderWithDetails; changed: boolean }> {
  const own = await ownOrder(user, id);

  let changed: boolean;
  try {
    ({ data: changed } = await supabaseAdmin
      .rpc('abandon_checkout', {
        p_order_id: id,
        p_reason: 'CUSTOMER_CANCELLED',
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError());
  } catch (err) {
    const current = raisedByDatabase(err, 'INVALID_STATUS_TRANSITION');
    if (current)
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Order #${String(current.orderNumber)} is ${String(current.status)}: only an unpaid checkout can be abandoned.`,
      );
    throw err;
  }
  if (changed) invalidateMenus(own.store_id);
  return { order: await loadOrder(id), changed };
}

/**
 * POST /api/orders/:id/payment/confirm: the customer is back from the payment page. What the provider says decides,
 * read server to server (confirmPaidOrder): paid → the order, placed; failed → the order, still waiting, with its
 * payment FAILED so the page offers Try again; still pending → 409 PAYMENT_NOT_COMPLETED; the hold gone with nothing
 * paid → 409 CHECKOUT_EXPIRED. An order past its checkout is answered as it is. Only the customer's own order.
 */
export async function confirmCheckoutPayment(
  user: AuthUser,
  id: string,
  ctx: PaymentContext,
): Promise<OrderWithDetails> {
  const own = await ownOrder(user, id);
  if (own.status !== 'PENDING_PAYMENT' && own.status !== 'ABANDONED') return own;
  const status = await confirmPaidOrder(id, ctx);
  const order = await loadOrder(id);
  if (status === 'PAID') return order;
  const holdOver =
    order.status === 'ABANDONED' ||
    (order.hold_expires_at !== null && new Date(order.hold_expires_at).getTime() <= Date.now());
  if (holdOver) throw checkoutExpired(order.id, order.order_number);
  if (status === 'FAILED') return order;
  throw paymentNotCompleted(order.id, order.order_number);
}

/**
 * POST /api/orders/:id/payment/session: Try again after a failed or abandoned payment page, while the hold lasts. The
 * same provider order (its create is idempotent on our order id), through the payment's own provider.
 */
export async function newPaymentSession(
  user: AuthUser,
  id: string,
  ctx: RequestContext,
): Promise<Omit<Checkout, 'replayed'>> {
  const own = await ownOrder(user, id);
  return pay(
    own,
    () => (own.payment ? gatewayOf(own.payment.provider) : paymentGateway()),
    user,
    ctx,
  );
}

/** The customer's own order; anyone else's is 404, as a missing one is. */
async function ownOrder(user: AuthUser, id: string): Promise<OrderWithDetails> {
  if (!isUuid(id)) throw notFound('Order not found.');
  const { data: own } = await selectOrders()
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle()
    .throwOnError();
  if (!own) throw notFound('Order not found.');
  return own;
}

async function loadOrder(id: string): Promise<OrderWithDetails> {
  const { data } = await selectOrders().eq('id', id).single().throwOnError();
  return data;
}

/**
 * Whether a stored order is what this request asks for: the same items and quantities (after merging), and the same
 * pickup details. `customerName` is the resolved name; without it, a request that sent none matches any name.
 */
function matchesRequest(
  order: OrderWithDetails,
  input: QuoteInput,
  customerName = input.customerName,
): boolean {
  // Line by line: each requested line has its own stored line of the same item, quantity and requested options (as the
  // request named them, sorted; the defaults create_checkout added are not part of the comparison, P3.2).
  const unused = [...order.order_items];
  const sameItems =
    input.items.length === unused.length &&
    input.items.every((asked) => {
      const i = unused.findIndex(
        (line) =>
          line.menu_item_id === asked.menuItemId &&
          line.quantity === asked.quantity &&
          line.requested_modifier_option_ids.join(',') === asked.modifierOptionIds.join(',') &&
          (line.note ?? null) === (asked.note ?? null),
      );
      if (i < 0) return false;
      unused.splice(i, 1);
      return true;
    });
  return (
    sameItems &&
    (customerName === undefined || customerName === order.customer_name) &&
    // An order saved before numbers kept their country code holds 9876543210 or 447700900123: the same numbers.
    (input.customerPhone === undefined
      ? order.customer_phone === null
      : withCountryCode(input.customerPhone) === withCountryCode(order.customer_phone)) &&
    (input.note ?? null) === order.note &&
    // A client that named no run let the API pick it: any run matches. An order with no run matches any too: a run id
    // is ignored while pre-orders are off (cartRun), and the flag may have been turned on before this retry.
    (input.windowRunId === undefined ||
      order.window_run_id === null ||
      input.windowRunId === order.window_run_id)
  );
}
