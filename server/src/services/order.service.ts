import {
  ACTIVE_STATUSES,
  FINISHED_STATUSES,
  HIDDEN_STATUSES,
  LISTED_STATUSES,
  exitsOf,
  refusedMoveMessage,
  sourcesOf,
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
import {
  type PickupInput,
  type QuoteInput,
  type RejectOrderInput,
  type RejectReason,
  type StatedReason,
} from '../schemas/order.schema';
import type { OrderPrepDto } from '../types/api';
import type { AuthUser, RequestContext } from '../types/auth';
import type { Tables } from '../types/database';
import { ORDER_STATUSES, type OrderStatus, type Role } from '../types/enums';
import {
  AppError,
  batchTooEarly,
  insufficientStock,
  itemUnavailable,
  modifierInvalid,
  modifierRequired,
  modifiersNotAllowed,
  cancelTermsChanged,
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
import { paiseToRupees, percentOfPaise } from '../utils/money';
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
import { isEnabled } from './flags.service';
import { estimateFor, invalidateStoreEta } from './eta.service';
import { invalidateMenus } from './menu.service';
import { invalidateStoreDisplay } from './pickup.service';
import { loadItemModifiers, type ItemModifiers } from './modifier.service';
import { getSettings } from './settings.service';
import { describeWhen } from '../domain/schedule';
import { computeOpenState, loadSchedule } from './schedule.service';
import { getStore } from './store.service';
import { getStoreSettings } from './storeSettings.service';
import { loadPreorders } from './orderWindow.service';
import { cartRun, preorderPlacementError } from './preorder.service';

/**
 * The states the staff commands move between: accepting and rejecting (P5 PR 14, accept_order and reject_order), the
 * board's moves, and a late collection (EXPIRED → COLLECTED, P5 PR 18: collect_order, which moves no money for an
 * order already settled when it expired).
 */
const STAFF_ROUTE_STATUSES: readonly OrderStatus[] = [
  'AWAITING_ACCEPTANCE',
  'EXPIRED',
  'REJECTED',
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
 * One checked line, in the shape the create_checkout database function takes. `unit_price_paise` is the price this request
 * charged for: create_checkout stores its own read of menu_items and refuses the order (PRICE_CHANGED) if that differs.
 */
type OrderLine = {
  menu_item_id: string;
  name: string;
  quantity: number;
  unit_price_paise: number;
  modifier_option_ids: string[];
  note: string | null;
};

interface UpdatedOrder {
  order: OrderWithDetails;
  /** It already had this status (a retried request, a second device): nothing changed and nothing was emitted. */
  repeated: boolean;
}

/** What placing an order reads first, in one round trip: everything the checks and the pricing need. */
type OrderReads = Awaited<ReturnType<typeof readOrderInputs>>;

/**
 * The reads createCheckout and quoteCheckout start from. None depends on another, so they go out together: one round
 * trip to the database instead of one each (test/api/order-reads.test.ts).
 */
export async function readOrderInputs(user: AuthUser, input: QuoteInput) {
  // Ids that are not UUIDs (e.g. a cart saved before the move to Supabase) cannot exist, so they are not queried.
  const ids = input.items.map((line) => line.menuItemId).filter(isUuid);
  const now = new Date();
  const [
    existing,
    settings,
    store,
    schedule,
    customerName,
    menuItems,
    modifiersOn,
    preordersOn,
    windows,
  ] = await Promise.all([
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
    // Pre-orders (P7-B.5): dark until the flag is on, when an item of a live window is sold only through its runs.
    isEnabled('order_windows', { storeId: input.storeId }),
    isUuid(input.storeId) ? loadPreorders(input.storeId, now) : [],
  ]);
  return {
    existing,
    settings,
    store,
    schedule,
    customerName,
    menuItems,
    modifiersOn,
    preordersOn,
    windows,
    now,
  };
}

/**
 * P15 parts 06 and 08: while verify_email_to_order is on, an account whose email is not proved may not place an order;
 * while verify_phone_to_order is on, the order's contact number must be the account's proved one (an admin is not asked:
 * docs/PERMISSIONS.md). Both missing are named at once; the client proves the email first, then the number it was
 * given, and places the order again. A replay of one already placed still answers (checked before this).
 */
export async function requireVerifiedToOrder(
  user: AuthUser,
  storeId: string,
  customerPhone?: string,
): Promise<void> {
  const ctx = { userId: user.id, role: user.role, storeId };
  const [emailOn, phoneOn] = await Promise.all([
    isEnabled('verify_email_to_order', ctx),
    // An admin still owed a second factor is a customer for now (requireAuth), but never verifies a phone either.
    user.role === 'ADMIN' || user.adminMfaPending ? false : isEnabled('verify_phone_to_order', ctx),
  ]);
  if (!emailOn && !phoneOn) return;
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('email_verified_at, phone, phone_verified_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  const email = emailOn && data.email_verified_at === null;
  // Digits only: 919876543210 and +919876543210 are the same number.
  const digits = (value: string | null) => (value ?? '').replace(/\D/g, '');
  const phone =
    phoneOn &&
    (data.phone_verified_at === null || digits(customerPhone ?? data.phone) !== digits(data.phone));
  if (email || phone) throw verificationRequired({ email, phone });
}

/**
 * The checks before any stock is touched, then the lines priced from the database: the lines limit, the store open and
 * not paused, each item on this store's menu, its options, and any price the customer saw. The database checks the
 * store, availability and prices again under its own locks.
 */
export async function priceOrder(reads: OrderReads, input: QuoteInput) {
  const { settings, store, schedule, menuItems, modifiersOn, now } = reads;
  const maxLines = settings.max_lines_per_order;
  if (input.lineCount > maxLines)
    throw validationError(`An order can have at most ${maxLines} items.`);

  // Another store's item is not on this store's menu: it is "not found" here, so an order never mixes stores and
  // never draws down another store's stock.
  const byId = new Map(
    menuItems.filter((item) => item.store_id === store.id).map((item) => [item.id, item]),
  );
  const run = cartRun(reads, input, byId);
  // A pre-order skips the store's hours and pause: its window is the rule (the user, 15 December 2026).
  if (!run) {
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
  }
  // A note only where the café takes notes and, for a pre-order, its window too (create_checkout checks again).
  if (!store.allow_order_notes || (run && !run.window.allowNotes)) {
    if (input.note) throw validationError(NOTES_OFF, 'note');
    if (input.items.some((line) => line.note)) throw validationError(NOTES_OFF, 'items');
  }
  if (run && !run.window.allowModifiers) {
    const chose = input.items.find((line) => line.modifierOptionIds.length > 0);
    if (chose)
      throw modifiersNotAllowed(chose.menuItemId, byId.get(chose.menuItemId)?.name ?? 'This item');
  }
  const modifiers = modifiersOn ? await loadItemModifiers(store.id, [...byId.keys()]) : null;
  // A window without options cooks each item's fixed choice: it is priced with it, as create_checkout prices it.
  const fixed =
    run && !run.window.allowModifiers && modifiers
      ? (menuItemId: string) => run.window.items.get(menuItemId)?.fixedOptionIds ?? []
      : undefined;
  const priced = priceLines(
    input.items,
    byId,
    store.id,
    store.max_quantity_per_item,
    modifiers,
    fixed,
  );
  return { ...priced, run };
}

const NOTES_OFF = 'Notes are not taken with this order.';

/**
 * A refusal from create_checkout as the customer's error: the same answers the checks before it give.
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
  const preorder = preorderPlacementError(err);
  if (preorder) return preorder;
  const options = raisedByDatabase(err, 'MODIFIERS_NOT_ALLOWED');
  if (options) return modifiersNotAllowed(String(options.menuItemId), String(options.name));
  if (raisedByDatabase(err, 'NOTE_NOT_ALLOWED')) return validationError(NOTES_OFF, 'note');
  return err;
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

/**
 * The promise for a paid order as its money lands (P6.1): its lines at its store, with the queue as it is now; the
 * high end, as the placement used to pass it. confirmPaidOrder hands it to confirm_payment.
 */
export async function paidOrderEtaMinutes(orderId: string, storeId: string): Promise<number> {
  const [store, { data: lines }] = await Promise.all([
    getStore(storeId),
    supabaseAdmin
      .from('order_items')
      .select('quantity, item:menu_items (prep_offset_minutes)')
      .eq('order_id', orderId)
      .throwOnError(),
  ]);
  const eta = await estimateFor(
    store,
    lines.map((line) => ({
      quantity: line.quantity,
      prepOffset: line.item?.prep_offset_minutes ?? 0,
    })),
  );
  return eta.high;
}

/** When a pause ends, for STORE_PAUSED's message; null for a pause until resumed. */
function pausedBack(until: Date | null, now: Date, timeZone: string) {
  return until ? { pausedUntil: until, when: describeWhen(until, now, timeZone) } : null;
}

/**
 * GET /api/orders: the caller's own orders, newest first, bounded to `customer_order_history_limit` (a site setting)
 * because the list is polled. A store's board reads its orders through listStoreOrders. An unpaid or abandoned order is
 * never listed (HIDDEN_STATUSES).
 */
export async function listOrders(
  user: AuthUser,
  status?: OrderStatus,
  /** One café's only (the WhatsApp bot's "My orders"): filtered before the history limit applies. */
  storeId?: string,
): Promise<OrderWithDetails[]> {
  if (status && HIDDEN_STATUSES.includes(status)) return [];
  const settings = await getSettings();
  let query = selectOrders()
    .order('created_at', { ascending: false })
    .eq('user_id', user.id)
    .in('status', status ? [status] : LISTED_STATUSES);
  if (storeId) query = query.eq('store_id', storeId);
  const { data: orders } = await query.limit(settings.customer_order_history_limit).throwOnError();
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
  // A pre-order is cooked as its run's batch, never in the line, until its cutoff (P7-B.5): the cutoff itself, as the board
  // reads it, not the sweep's closed_at a minute later.
  const now = Date.now();
  const placed = orders.filter(
    (order) =>
      order.status === 'PLACED' &&
      (!order.window_run_id ||
        (order.window_run !== null && Date.parse(order.window_run.cutoff_at) <= now)),
  );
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

/** The pickup tokens of the store's orders among `ids` (the WhatsApp inbox names a chat by its order's token). */
export async function pickupTokens(
  storeId: string,
  ids: string[],
): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map();
  const { data } = await supabaseAdmin
    .from('orders')
    .select('id, pickup_token')
    .in('id', ids)
    .eq('store_id', storeId)
    .throwOnError();
  return new Map(data.map((order) => [order.id, order.pickup_token]));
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
    forOwner ? customerCancel(order, user.role) : null,
  ]);
  return { order, forOwner, timeline, cancel };
}

/** What the customer may do about their order now: cancel until `until` (null: while this status lasts), getting back
 * refundPercent of the total, refundPaise. */
export interface CustomerCancel {
  until: Date | null;
  refundPercent: number;
  refundPaise: number;
}

/**
 * Whether the order's customer may cancel it now, under the terms it was placed with, until when and for how much; null
 * when they may not. The minutes count from paying.
 */
async function customerCancel(
  order: OrderWithDetails,
  /** The owner's role this request (callers hold the owner): what a flag rule by role reads. */
  role: Role,
): Promise<CustomerCancel | null> {
  // The order machine's customer moves, AWAITING_ACCEPTANCE among them (always free: the store has not said yes).
  if (!sourcesOf('CANCELLED', 'CUSTOMER').includes(order.status)) return null;
  // The café broke its promise (detect_sla_breaches): cancellable for a full refund whatever the terms say, as long as
  // the order can still be cancelled at all. cancel_order forces 100% too.
  if (order.sla_breached_at) {
    return { until: null, refundPercent: 100, refundPaise: order.total_paise };
  }
  // Cancelling by the store's policy waits for cancellation_by_customer (P5.8, per store). Taking back an order the
  // café has not accepted yet, and the breach above, are the customer's whatever the flag (/break, 23 December 2026).
  if (
    order.status !== 'AWAITING_ACCEPTANCE' &&
    // The owner too, with the role they are signed in with, so a rule by role or percentage means what it says
    // (review of PR 348).
    !(await isEnabled('cancellation_by_customer', {
      storeId: order.store_id,
      userId: order.user_id,
      role,
    }))
  )
    return null;
  const [{ data: kept }, settings] = await Promise.all([
    supabaseAdmin
      .from('orders')
      .select('policy_snapshot, paid_at')
      .eq('id', order.id)
      .single()
      .throwOnError(),
    getSettings(),
  ]);
  // Placed before orders kept their terms.
  if (kept.policy_snapshot === null) return null;
  // Written only by create_checkout, from the policy this API computed.
  const terms = kept.policy_snapshot as unknown as PolicySnapshot;
  // The minutes count from paying (cancel_order refunds the payment); an order from before P5 was paid as it was placed.
  const judged = { status: order.status, paidAt: new Date(kept.paid_at ?? order.created_at) };
  const { allowed, refundPercent } = evaluateCancellation(
    terms,
    judged,
    { by: 'CUSTOMER' },
    new Date(),
    settings.max_cancellation_fee_percent,
  );
  if (!allowed) return null;
  return {
    until: cancellableUntil(terms, judged),
    refundPercent,
    // cancel_order's own rounding of the same share; nothing for an order with no paid payment (placed through the
    // retired simulated order route, paid at the counter), which cancel_order refunds nothing.
    refundPaise: ['PAID', 'PARTIALLY_REFUNDED'].includes(order.payment?.state ?? '')
      ? percentOfPaise(order.total_paise, refundPercent)
      : 0,
  };
}

/**
 * The customer cancels their own order: refused once its terms no longer allow it, and by update_order_status when
 * the café moved it after this read (it may leave only the status judged here). A repeat answers the cancelled order.
 */
export async function cancelOwnOrder(
  user: AuthUser,
  id: string,
  ctx: RequestContext,
  /** The refund percentage the customer was shown and confirmed; a cancel that would now give less is refused. */
  shownPercent?: number,
): Promise<UpdatedOrder> {
  const order = await getOrder(user, id);
  // Someone who works at the store can read the order, but only its customer cancels it here.
  if (order.user_id !== user.id) throw notFound('Order not found.');
  if (order.status === 'CANCELLED') return { order, repeated: true };
  const terms = await customerCancel(order, user.role);
  if (!terms) throw notCancellable();
  // cancel_order commits exactly this judgement's percentage (or 100), so checking it here binds the refund to what
  // the customer confirmed.
  if (shownPercent !== undefined && terms.refundPercent < shownPercent) throw cancelTermsChanged();

  let changed: boolean;
  try {
    // The status judged here: a move since (the café started it) is refused, not refunded by the wrong stage's terms.
    changed = await cancel(id, ctx, {
      by: 'CUSTOMER',
      expected: order.status,
      refundPercent: terms.refundPercent,
    });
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
  /** Why the store rejects (P5.5) or cancels (P5.8); required for REJECTED, OTHER when a cancel gives none. */
  stated?: StatedReason,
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
        : nextStatus === 'PLACED'
          ? await accept(id, ctx)
          : nextStatus === 'REJECTED'
            ? await reject(id, { reason: stated?.reason ?? 'OTHER', note: stated?.note }, ctx)
            : nextStatus === 'CANCELLED'
              ? await cancel(id, ctx, {
                  by: 'STORE',
                  expected: null,
                  refundPercent: 100,
                  reason: stated?.reason ?? 'OTHER',
                  note: stated?.note,
                })
              : await transition(id, nextStatus, ctx);
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Order not found.');
    if (raisedByDatabase(err, 'PREORDER_BEFORE_CUTOFF')) throw batchTooEarly();
    const current = raisedByDatabase(err, 'INVALID_STATUS_TRANSITION');
    if (current) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        (ORDER_STATUSES as readonly unknown[]).includes(current.status)
          ? refusedMoveMessage(
              Number(current.orderNumber),
              current.status as OrderStatus,
              nextStatus,
            )
          : `Order #${String(current.orderNumber)} cannot move from ${String(current.status)} to ${nextStatus}.`,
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
  // Cancelling and rejecting put the items back in stock (a repeat moved nothing, so a retry would not get here again).
  const restocked = changed && (nextStatus === 'CANCELLED' || nextStatus === 'REJECTED');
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

/** update_order_status: true when the order moved now, false for a repeat. Cancels go through cancel(). */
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
 * cancel_order: the refund share applied to the total and any fee posted, in one transaction with the status and the
 * stock (back only before PREPARING). The store's cancel is always 100%. True when cancelled now, false for a repeat.
 */
async function cancel(
  id: string,
  ctx: RequestContext,
  how: {
    by: 'CUSTOMER' | 'STORE';
    /** The status the customer saw; null for the store, which may cancel from either of its statuses. */
    expected: OrderStatus | null;
    refundPercent: number;
    reason?: RejectReason;
    note?: string;
  },
): Promise<boolean> {
  const { data: cancelled } = await supabaseAdmin
    .rpc('cancel_order', {
      p_order_id: id,
      // The generated type has no null for a defaulted argument; SQL takes null as "no expectation".
      p_expected_status: how.expected as OrderStatus,
      p_by: how.by,
      p_refund_percent: how.refundPercent,
      p_reason: how.reason,
      p_note: how.note,
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
  return cancelled;
}

/** accept_order (AWAITING_ACCEPTANCE → PLACED): true when accepted now, false for a repeat. */
async function accept(id: string, ctx: RequestContext): Promise<boolean> {
  const { data: accepted } = await supabaseAdmin
    .rpc('accept_order', { p_order_id: id, p_actor: ctx.actor, p_request_id: ctx.requestId })
    .throwOnError();
  return accepted;
}

/** reject_order: the stock back and the whole payment refunded, in one transaction. False for a repeat. */
async function reject(
  id: string,
  rejection: RejectOrderInput,
  ctx: RequestContext,
): Promise<boolean> {
  const { data: rejected } = await supabaseAdmin
    .rpc('reject_order', {
      p_order_id: id,
      p_reason: rejection.reason,
      p_note: rejection.note,
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
  return rejected;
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
  requested: QuoteInput['items'],
  byId: Map<string, MenuItem>,
  storeId: string,
  maxQuantity: number,
  modifiers: ItemModifiers | null,
  // A pre-order's fixed choices (P7-B.5), priced instead of the options sent (none may be sent there).
  fixedOptions?: (menuItemId: string) => string[],
): { lines: OrderLine[]; totalPaise: number } {
  const perItem = new Map<string, number>();
  for (const { menuItemId, quantity } of requested)
    perItem.set(menuItemId, (perItem.get(menuItemId) ?? 0) + quantity);
  let totalPaise = 0;
  const lines = requested.map(
    ({ menuItemId, quantity, expectedUnitPrices, modifierOptionIds, note }) => {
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
      const priced = priceLine(
        item.price_paise,
        groups,
        fixedOptions ? fixedOptions(menuItemId) : modifierOptionIds,
        modifiers !== null,
      );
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
        note: note ?? null,
      };
    },
  );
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

/**
 * Which of `aggregateIds` a `type` event recorded for request `requestId`, or null: the request that created it, as
 * emit_event kept it (a WhatsApp chat's retry knows its complaint by this, review of #340).
 */
export async function aggregateOpenedBy(
  type: string,
  aggregateIds: string[],
  requestId: string,
): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('aggregate_id')
    .eq('type', type)
    .eq('request_id', requestId)
    .in('aggregate_id', aggregateIds)
    .limit(1)
    .throwOnError();
  return data[0]?.aggregate_id ?? null;
}
