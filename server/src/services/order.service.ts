import {
  ACTIVE_STATUSES,
  FINISHED_STATUSES,
  HIDDEN_STATUSES,
  LISTED_STATUSES,
  exitsOf,
} from '../domain/orderMachine';
import {
  cancellableUntil,
  evaluateCancellation,
  type PolicySnapshot,
} from '../domain/cancellation';
import { prepOrder } from '../domain/prepOrder';
import { accessFor, can, type Capability } from '../domain/permissions';
import { LIMITS } from '../schemas/limits';
import { OTHERS_CATEGORY } from '../schemas/menuItem.schema';
import { type CreateOrderInput, type PickupInput, type QuoteInput } from '../schemas/order.schema';
import type { OrderPrepDto } from '../types/api';
import type { AuthUser, RequestContext } from '../types/auth';
import type { Tables } from '../types/database';
import { ORDER_STATUSES, type OrderStatus } from '../types/enums';
import {
  AppError,
  idempotencyKeyReused,
  insufficientStock,
  itemUnavailable,
  modifierInvalid,
  modifierRequired,
  notCancellable,
  notFound,
  pickupCodeInvalid,
  pickupCodesOff,
  pickupLocked,
  priceChanged,
  storeClosed,
  storePaused,
  validationError,
  verificationRequired,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { codeMatches, pickupCodesOn } from '../utils/pickupCode';
import { paiseToRupees } from '../utils/money';
import {
  TIMELINE_TYPES,
  actorUserId,
  selectOrders,
  type OrderTimeline,
  type OrderWithDetails,
} from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { invalidate } from '../utils/cache';
import { priceLine } from '../domain/pricing';
import { saveFirstPhone } from './auth.service';
import { isEnabled } from './flags.service';
import { estimateFor, invalidateStoreEta } from './eta.service';
import { invalidateMenus } from './menu.service';
import { invalidateStoreDisplay } from './pickup.service';
import { loadItemModifiers, type ItemModifiers } from './modifier.service';
import { simulatePayment } from './payment.service';
import { storePolicy } from './policy.service';
import { getSettings } from './settings.service';
import { describeWhen } from '../domain/schedule';
import { computeOpenState, loadSchedule } from './schedule.service';
import { getStore } from './store.service';
import { getStoreSettings } from './storeSettings.service';

/**
 * The states the staff status route moves between. Accepting and rejecting (P5 PR 14) and a late collection (PR 18)
 * get their own moves when they ship, with the refund and settlement that go with them.
 */
const STAFF_ROUTE_STATUSES: readonly OrderStatus[] = [
  'PLACED',
  'PREPARING',
  'READY',
  'COLLECTED',
  'CANCELLED',
];

/** The staff status route's moves: the order machine's staff moves between STAFF_ROUTE_STATUSES. */
export const ALLOWED_TRANSITIONS = Object.fromEntries(
  ORDER_STATUSES.map((from) => [
    from,
    STAFF_ROUTE_STATUSES.includes(from)
      ? exitsOf(from, 'STAFF').filter((to) => STAFF_ROUTE_STATUSES.includes(to))
      : [],
  ]),
) as Record<OrderStatus, OrderStatus[]>;

/**
 * A safety bound on active orders per staff request, far above any café's queue. Oldest first, so if it is ever hit
 * the newest wait, never the ones that have waited longest.
 */
const ACTIVE_ORDERS_HARD_MAX = 500;

type MenuItem = Tables<'menu_items'>;

/**
 * One checked line, in the shape the place_order database function takes. `unit_price_paise` is the price this request
 * charged for: place_order stores its own read of menu_items and refuses the order (PRICE_CHANGED) if that differs.
 */
type OrderLine = {
  menu_item_id: string;
  name: string;
  quantity: number;
  unit_price_paise: number;
  modifier_option_ids: string[];
};

/** What createOrder placed, and whether it was placed now or already existed under the same idempotency key. */
interface PlacedOrder {
  order: OrderWithDetails;
  replayed: boolean;
}

interface UpdatedOrder {
  order: OrderWithDetails;
  /** It already had this status (a retried request, a second device): nothing changed and nothing was emitted. */
  repeated: boolean;
}

/** What placing an order reads first, in one round trip: everything the checks and the pricing need. */
type OrderReads = Awaited<ReturnType<typeof readOrderInputs>>;

/**
 * The reads createOrder and createCheckout start from. None depends on another, so they go out together: one round
 * trip to the database instead of one each (test/api/order-reads.test.ts).
 */
export async function readOrderInputs(user: AuthUser, input: QuoteInput) {
  // Ids that are not UUIDs (e.g. a cart saved before the move to Supabase) cannot exist, so they are not queried.
  const ids = input.items.map((line) => line.menuItemId).filter(isUuid);
  const [existing, settings, store, schedule, customerName, menuItems, modifiersOn] =
    await Promise.all([
      input.idempotencyKey
        ? selectOrders()
            .eq('user_id', user.id)
            .eq('idempotency_key', input.idempotencyKey)
            .maybeSingle()
            .throwOnError()
            .then(({ data }) => data)
        : null,
      // A site setting, read through the cache: an admin's change can take up to the 10 s TTL on other instances, which
      // is harmless for a cap this generous.
      getSettings(),
      getStore(input.storeId),
      // Uncached, like the store: a write never reads through the cache.
      loadSchedule(input.storeId),
      input.customerName ?? lookupUserName(user.id),
      supabaseAdmin
        .from('menu_items')
        .select()
        .in('id', ids)
        .throwOnError()
        .then(({ data }) => data),
      // Options (P3.2) where the store's flag is on, evaluated as the menu evaluates it (the store alone), so checkout
      // never disagrees with what the menu showed; the database is told the same answer.
      isEnabled('modifiers', { storeId: input.storeId }),
    ]);
  return { existing, settings, store, schedule, customerName, menuItems, modifiersOn };
}

/**
 * P15 part 06: while verify_email_to_order is on, an account whose email is not proved may not place an order (a replay
 * of one already placed still answers). The client opens its verify sheet and places the order again.
 */
export async function requireVerifiedToOrder(user: AuthUser, storeId: string): Promise<void> {
  const ctx = { userId: user.id, role: user.role, storeId };
  if (!(await isEnabled('verify_email_to_order', ctx))) return;
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('email_verified_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  if (data.email_verified_at === null) throw verificationRequired({ email: true, phone: false });
}

/**
 * The checks before any stock is touched, then the lines priced from the database: the lines limit, the store open and
 * not paused, each item on this store's menu, its options, and any price the customer saw. The database checks the
 * store, availability and prices again under its own locks.
 */
export async function priceOrder(reads: OrderReads, input: QuoteInput) {
  const { settings, store, schedule, menuItems, modifiersOn } = reads;
  const maxLines = settings.max_lines_per_order;
  if (input.lineCount > maxLines)
    throw validationError(`An order can have at most ${maxLines} items.`);

  const now = new Date();
  const { state, nextChangeAt } = computeOpenState(store, schedule, now);
  if (state === 'PAUSED')
    throw storePaused(store.name, pausedBack(nextChangeAt, now, store.timezone));
  if (state !== 'OPEN' && state !== 'CLOSING_SOON')
    throw storeClosed(
      store.name,
      nextChangeAt
        ? { nextChangeAt, when: describeWhen(nextChangeAt, now, store.timezone) }
        : undefined,
    );
  // Another store's item is not on this store's menu: it is "not found" here, so an order never mixes stores and
  // never draws down another store's stock.
  const byId = new Map(
    menuItems.filter((item) => item.store_id === store.id).map((item) => [item.id, item]),
  );
  const modifiers = modifiersOn ? await loadItemModifiers(store.id, [...byId.keys()]) : null;
  return priceLines(input.items, byId, store.id, store.max_quantity_per_item, modifiers);
}

/**
 * A refusal from place_order or create_checkout as the customer's error: the same answers the checks before it give.
 * Anything else is returned as it is.
 */
export function placementError(err: unknown, store: { name: string; timezone: string }): unknown {
  // The loser of a race for the last units is told exactly which item and how many are left.
  const stock = raisedByDatabase(err, 'INSUFFICIENT_STOCK');
  if (stock)
    return insufficientStock(String(stock.menuItemId), String(stock.name), Number(stock.available));
  // The price moved after this request priced it: nothing was placed, and the customer sees the new price.
  const changed = raisedByDatabase(err, 'PRICE_CHANGED');
  if (changed)
    return priceChanged(String(changed.menuItemId), String(changed.name), Number(changed.price));
  // An option changed between the checks and the database's read (sold out, removed, a group's rule).
  for (const [code, refuse] of [
    ['MODIFIER_REQUIRED', modifierRequired],
    ['MODIFIER_INVALID', modifierInvalid],
  ] as const) {
    const refused = raisedByDatabase(err, code);
    if (refused)
      return refuse(
        String(refused.menuItemId),
        String(refused.name),
        refused.group ? String(refused.group) : null,
      );
  }
  // Switched off or closed after the checks: the same refusals those checks give.
  const unavailable = raisedByDatabase(err, 'ITEM_UNAVAILABLE');
  if (unavailable) return itemUnavailable(String(unavailable.menuItemId), String(unavailable.name));
  if (raisedByDatabase(err, 'STORE_CLOSED')) return storeClosed(store.name);
  // Paused or stopped trading while this request ran: the same answers as the checks.
  const paused = raisedByDatabase(err, 'STORE_PAUSED');
  if (paused) {
    const until = paused.pausedUntil ? new Date(String(paused.pausedUntil)) : null;
    return storePaused(store.name, pausedBack(until, new Date(), store.timezone));
  }
  if (raisedByDatabase(err, 'NOT_FOUND')) return notFound('Store not found.');
  return err;
}

/**
 * Places a paid order (the old route, until PR 13). Prices are read from the database, never from the request:
 * store must be open -> validate items -> price lines (and match any price the customer saw) -> total ->
 * simulated payment -> place_order, which checks the store, availability and prices again under its own locks.
 * A repeated `idempotencyKey` returns the order that key already placed (the fast path below; place_order settles
 * the race of two simultaneous repeats), so a retry after a lost response never charges or reserves twice.
 *
 * place_order reserves the stock and writes the order in ONE transaction, so a refused order (sold out, or a price
 * changed since the charge) leaves no order rows and no stock decrements behind.
 */
export async function createOrder(
  user: AuthUser,
  input: CreateOrderInput,
  ctx: RequestContext,
): Promise<PlacedOrder> {
  const reads = await readOrderInputs(user, input);
  const { existing, store, customerName, modifiersOn } = reads;

  // A replay answers the order the key placed, even at a store that has stopped trading since.
  if (existing && existing.store_id === store.id && matchesRequest(existing, input))
    return { order: existing, replayed: true };
  // A store that is not trading (a draft, suspended, archived) takes no orders and is not there to the public: refused
  // before any other check, so no answer tells it apart from an unknown id.
  if (store.status !== 'ACTIVE') throw notFound('Store not found.');
  // The same key at another store, or for another order, is never a replay.
  if (existing) throw idempotencyKeyReused(existing.id, existing.order_number);
  await requireVerifiedToOrder(user, store.id);

  const { lines, totalPaise } = await priceOrder(reads, input);
  // The promise for this cart and the queue now (P6.1); place_order bounds it and starts the clock.
  const eta = await cartEta(reads, input);
  // The cancellation terms of this moment, which the order keeps whatever the café or an admin changes later.
  const policy = await storePolicy(store);
  // A real gateway would be charged here. With one, a refusal from place_order (sold out, price changed) must refund it.
  const paymentStatus = await simulatePayment(totalPaise);

  let orderId: string;
  try {
    ({ data: orderId } = await supabaseAdmin
      .rpc('place_order', {
        p_user_id: user.id,
        p_store_id: store.id,
        p_customer_name: customerName,
        p_customer_phone: input.customerPhone,
        p_note: input.note,
        p_payment_status: paymentStatus,
        p_lines: lines,
        p_idempotency_key: input.idempotencyKey,
        // Recorded with the order.placed event the function emits in the same transaction.
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
        p_modifiers_enabled: modifiersOn,
        p_promised_minutes: eta.high,
        p_policy_snapshot: { ...policy },
      })
      .throwOnError());
  } catch (err) {
    throw placementError(err, store);
  } finally {
    // Placed or refused for stock, the cached menu's stock counts are out of date either way; the queue may have grown.
    invalidateMenus(store.id);
    invalidateStoreEta(store.id);
  }

  const { data: order } = await selectOrders().eq('id', orderId).single().throwOnError();
  // place_order answers a key it already saw (two requests racing past the check above) with the stored order, which
  // must be the same order this request asked for.
  if (input.idempotencyKey && !matchesRequest(order, input, customerName)) {
    throw idempotencyKeyReused(order.id, order.order_number);
  }
  // Only now: a request refused above must not leave its number on the profile.
  await saveFirstPhone(user.id, input.customerPhone, ctx);
  return { order, replayed: false };
}

/** The wait for this cart at its store now (P6.1): each line's item's extra time, from the items already read. */
export function cartEta(reads: OrderReads, input: QuoteInput) {
  const offsets = new Map(reads.menuItems.map((item) => [item.id, item.prep_offset_minutes]));
  return estimateFor(
    reads.store,
    input.items.map((line) => ({
      quantity: line.quantity,
      prepOffset: offsets.get(line.menuItemId) ?? 0,
    })),
  );
}

/** When a pause ends, for STORE_PAUSED's message; null for a pause until resumed. */
function pausedBack(until: Date | null, now: Date, timeZone: string) {
  return until ? { pausedUntil: until, when: describeWhen(until, now, timeZone) } : null;
}

/**
 * Whether a stored order is what this request asks for: the same items and quantities (after merging), and the same
 * pickup details. `customerName` is the resolved name; without it, a request that sent none matches any name.
 */
export function matchesRequest(
  order: OrderWithDetails,
  input: CreateOrderInput,
  customerName = input.customerName,
): boolean {
  // Line by line: each requested line has its own stored line of the same item, quantity and requested options (as the
  // request named them, sorted; the defaults place_order added are not part of the comparison, P3.2).
  const unused = [...order.order_items];
  const sameItems =
    input.items.length === unused.length &&
    input.items.every((asked) => {
      const i = unused.findIndex(
        (line) =>
          line.menu_item_id === asked.menuItemId &&
          line.quantity === asked.quantity &&
          line.requested_modifier_option_ids.join(',') === asked.modifierOptionIds.join(','),
      );
      if (i < 0) return false;
      unused.splice(i, 1);
      return true;
    });
  return (
    sameItems &&
    (customerName === undefined || customerName === order.customer_name) &&
    input.customerPhone === order.customer_phone &&
    (input.note ?? null) === order.note
  );
}

/**
 * GET /api/orders: the caller's own orders, newest first, bounded to `customer_order_history_limit` (a site setting)
 * because the list is polled. A store's board reads its orders through listStoreOrders. An unpaid or abandoned order is
 * never listed (HIDDEN_STATUSES).
 */
export async function listOrders(
  user: AuthUser,
  status?: OrderStatus,
): Promise<OrderWithDetails[]> {
  if (status && HIDDEN_STATUSES.includes(status)) return [];
  const settings = await getSettings();
  const { data: orders } = await selectOrders()
    .order('created_at', { ascending: false })
    .eq('user_id', user.id)
    .in('status', status ? [status] : LISTED_STATUSES)
    .limit(settings.customer_order_history_limit)
    .throwOnError();
  return orders;
}

/**
 * The kitchen board of `storeIds` (the caller was admitted to each): every active order, and the newest
 * store's `staff_order_list_limit` finished ones (FINISHED_STATUSES) as history. One limit over every status used to cut the
 * orders that had waited longest as soon as enough newer orders existed, collected ones included, with nothing on the
 * board to say so. Newest first, as before; the board sorts, by each PLACED order's `prep` (P7-B.8).
 */
export async function listStoreOrders(
  storeIds: string[],
  status?: OrderStatus,
): Promise<StoreOrder[]> {
  if (storeIds.length === 0 || (status && HIDDEN_STATUSES.includes(status))) return [];
  const active = async (statuses: OrderStatus[]) =>
    withPrep(
      (
        await selectOrders()
          .in('store_id', storeIds)
          .in('status', statuses)
          .order('created_at', { ascending: true })
          .limit(ACTIVE_ORDERS_HARD_MAX)
          .throwOnError()
      ).data,
    );
  const finished = async (statuses: OrderStatus[]) =>
    // Each store keeps its own number of finished orders (its settings), so one query per store.
    // ponytail: N queries per poll for a caller at N stores; one windowed RPC if owners run many stores.
    (
      await Promise.all(
        storeIds.map(async (id) =>
          selectOrders()
            .eq('store_id', id)
            .in('status', statuses)
            .order('created_at', { ascending: false })
            .limit((await getStoreSettings(id)).staff_order_list_limit)
            .throwOnError(),
        ),
      )
    ).flatMap(({ data }) => data.map((order) => ({ ...order, prep: null })));

  if (status)
    return ACTIVE_STATUSES.includes(status)
      ? (await active([status])).reverse()
      : (await finished([status])).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const [open, done] = await Promise.all([active(ACTIVE_STATUSES), finished(FINISHED_STATUSES)]);
  return [...open, ...done].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

type StoreOrder = OrderWithDetails & { prep: OrderPrepDto | null };

/** Each PLACED order's place in its own store's line, by that store's `prep_group_minutes`; null for the others. */
async function withPrep(orders: OrderWithDetails[]): Promise<StoreOrder[]> {
  const placed = orders.filter((order) => order.status === 'PLACED');
  const places = new Map<string, OrderPrepDto>();
  for (const storeId of new Set(placed.map((order) => order.store_id))) {
    const queue = placed.filter((order) => order.store_id === storeId);
    const lined = prepOrder(
      queue.map((order) => ({
        id: order.id,
        createdAt: order.created_at,
        lines: order.order_items.map((line) => ({
          menuItemId: line.menu_item_id,
          name: line.name,
          // "Others" is where items with no category go: two of them have nothing in common to cook together.
          category: line.category === OTHERS_CATEGORY ? null : line.category,
          quantity: line.quantity,
        })),
      })),
      (await getStoreSettings(storeId)).prep_group_minutes,
    );
    for (const [id, prep] of lined) places.set(id, prep);
  }
  return orders.map((order) => ({ ...order, prep: places.get(order.id) ?? null }));
}

/**
 * The customer who placed it, or a caller whose access at its store holds `orders.view`. Any other order looks exactly
 * like a missing one (404), so ids cannot be probed.
 */
export async function getOrder(user: AuthUser, id: string): Promise<OrderWithDetails> {
  if (!isUuid(id)) throw notFound('Order not found.');
  const { data: order } = await selectOrders().eq('id', id).maybeSingle().throwOnError();
  if (!order) throw notFound('Order not found.');
  if (order.user_id !== user.id) accessToOrder(user, order, 'orders.view');
  return order;
}

/** GET /api/orders/:id: getOrder with its timeline (P6.4); the owner's names nobody at the store. */
export async function getOrderDetail(user: AuthUser, id: string) {
  const order = await getOrder(user, id);
  const forOwner = order.user_id === user.id;
  const [timeline, cancel] = await Promise.all([
    loadTimeline(order, forOwner),
    forOwner ? customerCancel(order) : null,
  ]);
  return { order, forOwner, timeline, cancel };
}

/**
 * Whether the order's customer may cancel it now, under the terms it was placed with, and until when; null when they
 * may not. The minutes count from placing, which is when POST /orders pays.
 */
async function customerCancel(order: OrderWithDetails): Promise<{ until: Date | null } | null> {
  // shortcut: an order with an online payment is refused, because nothing refunds it yet; P5 PR 16 adds the refund.
  if (order.payment !== null || !statusesLeadingTo('CANCELLED').includes(order.status)) return null;
  const [{ data: kept }, settings] = await Promise.all([
    supabaseAdmin
      .from('orders')
      .select('policy_snapshot')
      .eq('id', order.id)
      .single()
      .throwOnError(),
    getSettings(),
  ]);
  // Placed before orders kept their terms.
  if (kept.policy_snapshot === null) return null;
  // Written only by place_order and create_checkout, from the policy this API computed.
  const terms = kept.policy_snapshot as unknown as PolicySnapshot;
  const judged = { status: order.status, paidAt: new Date(order.created_at) };
  const { allowed } = evaluateCancellation(
    terms,
    judged,
    { by: 'CUSTOMER' },
    new Date(),
    settings.max_cancellation_fee_percent,
  );
  return allowed ? { until: cancellableUntil(terms, judged) } : null;
}

/**
 * The customer cancels their own order: refused once its terms no longer allow it, and by update_order_status when
 * the café moved it after this read (it may leave only the status judged here). A repeat answers the cancelled order.
 */
export async function cancelOwnOrder(
  user: AuthUser,
  id: string,
  ctx: RequestContext,
): Promise<UpdatedOrder> {
  const order = await getOrder(user, id);
  // Someone who works at the store can read the order, but only its customer cancels it here.
  if (order.user_id !== user.id) throw notFound('Order not found.');
  if (order.status === 'CANCELLED') return { order, repeated: true };
  if (!(await customerCancel(order))) throw notCancellable();

  let changed: boolean;
  try {
    changed = await transition(id, 'CANCELLED', ctx, [order.status]);
  } catch (err) {
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION')) throw notCancellable();
    throw err;
  }
  return finishMove(id, order.store_id, 'CANCELLED', changed);
}

/**
 * GET /api/stores/:storeId/orders/:orderId, after requireStore('orders.view'): one order of the board, with its
 * timeline naming the members who moved it. Another store's order, or one the board never lists, is 404.
 */
export async function getStoreOrder(storeId: string, id: string) {
  if (!isUuid(id)) throw notFound('Order not found.');
  const { data: order } = await selectOrders()
    .eq('id', id)
    .eq('store_id', storeId)
    .maybeSingle()
    .throwOnError();
  if (!order || HIDDEN_STATUSES.includes(order.status)) throw notFound('Order not found.');
  return { order, timeline: await loadTimeline(order, false) };
}

/**
 * The order's `order.*` events (kept 30 days), oldest first, and for the store the first names of the members
 * behind them; the owner's view names nobody, so it reads no profile.
 */
async function loadTimeline(order: OrderWithDetails, forOwner: boolean): Promise<OrderTimeline> {
  const { data: events } = await supabaseAdmin
    .from('domain_events')
    .select('type, actor, occurred_at')
    .eq('aggregate_type', 'order')
    .eq('aggregate_id', order.id)
    .in(
      'type',
      TIMELINE_TYPES.map((type) => `order.${type}`),
    )
    .order('occurred_at', { ascending: true })
    .throwOnError();
  const memberIds = forOwner
    ? []
    : [
        ...new Set(
          events
            .map((event) => actorUserId(event.actor))
            .filter((id): id is string => id !== null && id !== order.user_id),
        ),
      ];
  const memberNames = new Map<string, string>();
  if (memberIds.length > 0) {
    const { data: people } = await supabaseAdmin
      .from('profiles')
      .select('id, name')
      .in('id', memberIds)
      .throwOnError();
    for (const person of people)
      memberNames.set(person.id, person.name.trim().split(/\s+/)[0] || 'staff');
  }
  return { events, memberNames };
}

/**
 * POST …/orders/:orderId/reveal-phone, after requireStore('orders.viewCustomerPhone'): the customer's number, read
 * and audited in one transaction (reveal_customer_phone). Null when they left none; nothing is audited then.
 */
export async function revealCustomerPhone(
  storeId: string,
  id: string,
  ctx: RequestContext,
): Promise<string | null> {
  if (!isUuid(id)) throw notFound('Order not found.');
  try {
    const { data: phone } = await supabaseAdmin
      .rpc('reveal_customer_phone', {
        p_order_id: id,
        p_store_id: storeId,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    return phone;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Order not found.');
    throw err;
  }
}

/**
 * The caller's access at the order's store, when it holds `capability`; otherwise the order is not theirs to know
 * about, 404 like a missing one (CLAUDE.md §10), even where the store itself would answer 403.
 */
function accessToOrder(
  user: AuthUser,
  order: { store_id: string; store: { brand_id: string } },
  capability: Capability,
) {
  const access = accessFor(user, { id: order.store_id, brandId: order.store.brand_id }, capability);
  if (access === null || !can(access, capability)) throw notFound('Order not found.');
  return access;
}

/**
 * update_order_status locks the order and checks its status in one transaction, so two staff devices cannot overwrite
 * each other: the row only changes if its status is still one that ALLOWED_TRANSITIONS lets move to `nextStatus`.
 * A repeat of a change that already happened (a retried request, a second device) answers with the order unchanged.
 * Cancelling also puts the order's items back in stock, and every change emits its `order.<status>` event, all in the
 * same transaction.
 */
export async function updateOrderStatus(
  user: AuthUser,
  id: string,
  nextStatus: OrderStatus,
  requestCtx: RequestContext,
  /** The store route's store: an order of any other store is 404 there. */
  storeId: string,
  /** How a collection was verified (P6.2); without one, a hand-over checked by name (MANUAL). */
  pickup?: PickupInput,
): Promise<UpdatedOrder> {
  if (!isUuid(id)) throw notFound('Order not found.');
  // The order's store decides who may move it. Its store never changes, so reading it first leaves no race.
  const { data: placed } = await supabaseAdmin
    .from('orders')
    .select('store_id, store:stores!inner (brand_id)')
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  if (!placed || placed.store_id !== storeId) throw notFound('Order not found.');
  const access = accessToOrder(user, placed, 'orders.transition');
  const ctx = { ...requestCtx, actor: { ...requestCtx.actor, storeRole: access } };

  let changed: boolean;
  try {
    changed =
      nextStatus === 'COLLECTED'
        ? await collect(id, pickup ?? { method: 'MANUAL' }, ctx)
        : await transition(id, nextStatus, ctx);
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Order not found.');
    const current = raisedByDatabase(err, 'INVALID_STATUS_TRANSITION');
    if (current) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Order #${String(current.orderNumber)} cannot move from ${String(current.status)} to ${nextStatus}.`,
      );
    }
    throw err;
  }
  return finishMove(id, placed.store_id, nextStatus, changed);
}

/** After a move: drops the cached reads it made stale, and reads the order again. */
async function finishMove(
  id: string,
  storeId: string,
  nextStatus: OrderStatus,
  changed: boolean,
): Promise<UpdatedOrder> {
  // The queue the store's wait counts (PLACED, PREPARING) and the counter screen's READY tokens changed with any move;
  // before the re-read, which may fail.
  if (changed) {
    invalidateStoreEta(storeId);
    invalidateStoreDisplay(storeId);
  }
  // Cancelling puts the items back in stock (a repeated cancel moved nothing, so a retry would not get here again).
  const restocked = changed && nextStatus === 'CANCELLED';
  let order: OrderWithDetails;
  try {
    ({ data: order } = await selectOrders().eq('id', id).single().throwOnError());
  } catch (err) {
    // The re-read names the order's store; without it, drop every cached read rather than leave a menu showing the
    // restocked items as sold out until its TTL.
    if (restocked) invalidate();
    throw err;
  }
  if (restocked) invalidateMenus(order.store_id);
  return { order, repeated: !changed };
}

/** update_order_status: true when the order moved now, false for a repeat. */
async function transition(
  id: string,
  nextStatus: OrderStatus,
  ctx: RequestContext,
  from: OrderStatus[] = statusesLeadingTo(nextStatus),
): Promise<boolean> {
  const { data: changed } = await supabaseAdmin
    .rpc('update_order_status', {
      p_order_id: id,
      p_next_status: nextStatus,
      p_from_statuses: from,
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
  return changed;
}

/**
 * collect_order: QR and CODE carry the code the customer showed, checked here (the secret lives in the API) and
 * counted against the order there, under its lock. True when the order was collected now, false for a repeat.
 */
async function collect(id: string, pickup: PickupInput, ctx: RequestContext): Promise<boolean> {
  if (pickup.method !== 'MANUAL' && !pickupCodesOn()) throw pickupCodesOff();
  const { data: outcome } = await supabaseAdmin
    .rpc('collect_order', {
      p_order_id: id,
      p_method: pickup.method,
      p_code_ok: pickup.method !== 'MANUAL' && codeMatches(id.toLowerCase(), pickup.code),
      p_from_statuses: statusesLeadingTo('COLLECTED'),
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
  if (outcome === 'WRONG_CODE') throw pickupCodeInvalid();
  if (outcome === 'LOCKED') throw pickupLocked();
  return outcome === 'COLLECTED';
}

/** Every status from which staff may move an order to `target`. */
function statusesLeadingTo(target: OrderStatus): OrderStatus[] {
  return ORDER_STATUSES.filter((from) => ALLOWED_TRANSITIONS[from].includes(target));
}

/**
 * Checks each requested line and prices the order in paise from the items just read, for the payment. Every refusal
 * names the item (or, when the item is gone, identifies it by id) so the client can point at the exact cart line.
 * Lines arrive merged by item and options; the quantity cap counts all of an item's lines. A line's price is the item's
 * plus its options' (domain/pricing.ts; with `modifiers` null, the store offers none and options sent are refused).
 */
function priceLines(
  requested: CreateOrderInput['items'],
  byId: Map<string, MenuItem>,
  storeId: string,
  maxQuantity: number,
  modifiers: ItemModifiers | null,
): { lines: OrderLine[]; totalPaise: number } {
  const perItem = new Map<string, number>();
  for (const { menuItemId, quantity } of requested)
    perItem.set(menuItemId, (perItem.get(menuItemId) ?? 0) + quantity);
  let totalPaise = 0;
  const lines = requested.map(({ menuItemId, quantity, expectedUnitPrices, modifierOptionIds }) => {
    const item = byId.get(menuItemId);
    if (!item) {
      throw new AppError(400, 'ITEM_NOT_FOUND', 'One of the items is no longer on the menu.', {
        menuItemId,
        available: 0,
      });
    }
    if (!item.is_available) throw itemUnavailable(menuItemId, item.name);
    if ((perItem.get(menuItemId) ?? quantity) > maxQuantity) {
      throw validationError(
        `You can order at most ${maxQuantity} of ${item.name}. Please reduce the quantity in your cart.`,
      );
    }
    const groups = (modifiers?.groupIds.get(menuItemId) ?? []).flatMap((id) => {
      const group = modifiers?.groups.get(id);
      return group ? [group] : [];
    });
    const priced = priceLine(item.price_paise, groups, modifierOptionIds, modifiers !== null);
    if (!priced.ok) {
      // As for a changed price: the checkout reloads the menu, which must not be the cached copy that offered it.
      invalidateMenus(storeId);
      const refuse = priced.code === 'MODIFIER_REQUIRED' ? modifierRequired : modifierInvalid;
      throw refuse(menuItemId, item.name, priced.groupName ?? null);
    }
    // The customer saw another price (a cart kept from before a price change): refused before any charge.
    const price = paiseToRupees(priced.unitPricePaise);
    if (expectedUnitPrices.some((expected) => expected !== price)) {
      // The checkout reloads the menu after this refusal: a cached menu would show the old price and be refused again.
      invalidateMenus(storeId);
      throw priceChanged(menuItemId, item.name, price);
    }
    totalPaise += priced.unitPricePaise * quantity;
    return {
      menu_item_id: menuItemId,
      name: item.name,
      quantity,
      unit_price_paise: priced.unitPricePaise,
      modifier_option_ids: modifierOptionIds,
    };
  });
  return { lines, totalPaise };
}

async function lookupUserName(userId: string): Promise<string> {
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('name')
    .eq('id', userId)
    .single()
    .throwOnError();
  // A profile made before handle_new_user bounded the name may hold a longer one; the order still gets a valid name,
  // and the cut never leaves half of a surrogate pair (a lone surrogate is not valid JSON for the RPC).
  const name = profile.name.slice(0, LIMITS.nameMax);
  return /[\uD800-\uDBFF]$/.test(name) ? name.slice(0, -1) : name;
}
