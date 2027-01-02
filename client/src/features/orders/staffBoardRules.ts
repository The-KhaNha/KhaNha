import type { Order, RejectReason, StoreRun } from '../../types/api';
import { formatAgo } from '../../lib/format';
import { orderLineOptions } from '../menu/modifierRules';
import { tr, type Translate } from '../../lib/i18n';
import { STAFF_FILTERS, isTerminal, matchesFilter, type StaffFilterKey } from './orderStatus';

/** Active orders oldest-first (fair queue); finished orders newest-first after them. */
function byAge(a: Order, b: Order): number {
  const aDone = isTerminal(a.status) ? 1 : 0;
  const bDone = isTerminal(b.status) ? 1 : 0;
  if (aDone !== bDone) return aDone - bDone;
  const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  return aDone ? -diff : diff;
}

/**
 * The board's order: by age, with the PLACED orders among themselves in the kitchen's line (`prep.position`, P7-B.8).
 * They swap only the slots they already hold, because comparing some pairs by position and others by age has no
 * consistent answer in a list that mixes them with orders being prepared. Without `prep` (an older API), by age alone.
 */
export function queueOrder(orders: readonly Order[]): Order[] {
  const queue = [...orders].sort(byAge);
  const lined = queue
    .filter((order) => order.prep)
    .sort((a, b) => a.prep!.position - b.prep!.position);
  return queue.map((order) => (order.prep ? lined.shift()! : order));
}

/** How many orders each filter chip matches. */
export function countByFilter(orders: readonly Order[]): Record<StaffFilterKey, number> {
  const counts: Record<StaffFilterKey, number> = {
    ALL: 0,
    ACCEPT: 0,
    NEW: 0,
    PREPARING: 0,
    READY: 0,
    COLLECTED: 0,
  };
  for (const order of orders) {
    for (const f of STAFF_FILTERS) if (matchesFilter(order.status, f)) counts[f.key] += 1;
  }
  return counts;
}

/** A failed staff action, shown on its order card until the next action on that card or until it goes stale. */
export interface StaffActionError {
  /** As the server wrote it (or a `tr()` key): the card draws it with `t()`, so a switch of language reaches it. */
  message: string;
  /** The request never reached the API: the network, not the order, was the problem. */
  unreachable: boolean;
  /** When it failed (ms since epoch). */
  at: number;
}

/**
 * The card messages to show now. An "unreachable" error goes stale once the board has loaded again after it failed:
 * the connection is back, and a stale "We couldn't reach the server" would send staff chasing a problem that is gone.
 * Other errors (an invalid transition, a 403) stay until that card's next action.
 */
export function visibleActionErrors(
  errors: Record<string, StaffActionError>,
  boardUpdatedAt: number | null,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(errors)
      .filter(([, e]) => !(e.unreachable && boardUpdatedAt !== null && boardUpdatedAt > e.at))
      .map(([id, e]) => [id, e.message]),
  );
}

/** The board's columns: the To accept, New, Preparing, Ready and Done filters. */
export const LANES = STAFF_FILTERS.filter((f) => f.statuses !== null);

type LaneKey = Exclude<StaffFilterKey, 'ALL'>;

/** The lane an order sits in; null for a hidden status (an order not paid yet). */
export function laneOf(status: Order['status']): LaneKey | null {
  const lane = LANES.find((f) => matchesFilter(status, f));
  return (lane?.key as LaneKey | undefined) ?? null;
}

// Letters and digits only, lower-cased: "a017", "A-017" and "a 017" all find token A-017.
const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** True when the typed text is part of the order's token or the customer's name; empty text matches everything. */
export function matchesSearch(order: Order, query: string): boolean {
  const wanted = squash(query);
  if (wanted === '') return true;
  return [order.pickup?.token ?? `#${order.orderNumber}`, order.customerName].some((field) =>
    squash(field).includes(wanted),
  );
}

/** The orders per lane after the search, each lane in queue order (Done newest first). */
export function laneOrders(orders: readonly Order[], query: string): Record<LaneKey, Order[]> {
  const lanes: Record<LaneKey, Order[]> = {
    ACCEPT: [],
    NEW: [],
    PREPARING: [],
    READY: [],
    COLLECTED: [],
  };
  for (const order of orders) {
    const lane = laneOf(order.status);
    if (lane !== null && matchesSearch(order, query)) lanes[lane].push(order);
  }
  return {
    ACCEPT: queueOrder(lanes.ACCEPT),
    NEW: queueOrder(lanes.NEW),
    PREPARING: queueOrder(lanes.PREPARING),
    READY: queueOrder(lanes.READY),
    COLLECTED: queueOrder(lanes.COLLECTED),
  };
}

/**
 * A pre-order waits in the Pre-orders lane until its run's cutoff; everything else is in the live lanes, as is an order
 * whose run is not listed (its pickup ended) or whose runs could not be read. While the runs are still `loading`, every
 * pre-order waits: shown in the live lanes for that moment, it could be started days early on a slow link.
 */
export function splitPreorders(
  orders: readonly Order[],
  runs: readonly StoreRun[] | null,
  loading = false,
): { live: Order[]; waiting: Order[] } {
  const open = new Set(runs?.filter((run) => !run.closed).map((run) => run.id));
  if (loading) {
    const waiting = orders.filter((order) => order.preorder && !isTerminal(order.status));
    return { live: orders.filter((order) => !waiting.includes(order)), waiting };
  }
  const live: Order[] = [];
  const waiting: Order[] = [];
  for (const order of orders) {
    const waits = order.preorder && open.has(order.preorder.runId) && !isTerminal(order.status);
    (waits ? waiting : live).push(order);
  }
  return { live, waiting };
}

/**
 * What the new-order alert watches: the live lanes, once the runs have said which pre-orders are in them. Seeded while
 * they are all held back, a closed run's PLACED pre-orders would ring as new the moment the runs arrived.
 */
export function alertOrders(
  orders: Order[] | null,
  live: Order[],
  runsLoading: boolean,
): Order[] | null {
  return orders && !runsLoading ? live : null;
}

/** The PLACED orders in `orders` that the previous poll did not hold; null `known` is the first load: nothing is new. */
export function newPlacedOrders(
  known: ReadonlySet<string> | null,
  orders: readonly Order[],
): Order[] {
  return known === null ? [] : orders.filter((o) => o.status === 'PLACED' && !known.has(o.id));
}

/** From this width the board shows its lanes side by side, and the page drops the filter chips they replace. */
export const LANES_MEDIA = '(min-width: 768px)';

/** "5 min ago" for an order still in hand; a finished one, or a board with no clock yet, shows no age. */
export function orderAge(
  order: Pick<Order, 'status' | 'createdAt'>,
  now: number | undefined,
  t: Translate,
): string | null {
  if (isTerminal(order.status) || now === undefined) return null;
  return formatAgo(Date.parse(order.createdAt), now, t);
}

/** A tile names this many lines; the rest are counted ("+2 more") and read in the opened order. */
export const TILE_LINES = 3;

/** What a tile lists and what it leaves to the sheet; a hidden line's note or option must still be signalled. */
export function tileLines(order: Pick<Order, 'items'>) {
  const rest = order.items.slice(TILE_LINES);
  return {
    shown: order.items.slice(0, TILE_LINES),
    hidden: rest.length,
    // What to make differently, a note or an option ("no onion"), must not hide behind a plain "+2 more".
    hiddenHasExtras: rest.some((item) => Boolean(item.note) || Boolean(orderLineOptions(item))),
  };
}

/**
 * The board's one grid: as many tiles as fit (two on a phone, more across a laptop or a wide lane). In rem, so large
 * text drops it to one column by itself.
 */
export const TILE_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-2';

/** The reasons a store gives for turning an order down, in the order the picker lists them. */
export const REJECT_REASONS: readonly { key: RejectReason; label: string }[] = [
  { key: 'OUT_OF_STOCK', label: tr('Out of stock') },
  { key: 'TOO_BUSY', label: tr('Too busy right now') },
  { key: 'CLOSING', label: tr('Closing soon') },
  { key: 'OTHER', label: tr('Something else') },
];

/** What the reject sheet hands the board: the rejection, and whether to mark the order's items sold out after it. */
export interface RejectChoice {
  reason: RejectReason;
  note?: string;
  soldOut: boolean;
}

/** What the cancel sheet hands the board: the store's reason, and an optional note, for POST …/cancel. */
export type CancelChoice = Omit<RejectChoice, 'soldOut'>;

/** The API's bound on the note a store may leave with a rejection. */
export const REJECT_NOTE_MAX = 200;

/**
 * Whether cancelling or rejecting this order refunds money: a paid online payment, partly refunded or not (cancel_order
 * refunds what is left of either; a counter order has none).
 */
export function hasRefundablePayment(order: Pick<Order, 'payment'>): boolean {
  return order.payment?.state === 'PAID' || order.payment?.state === 'PARTIALLY_REFUNDED';
}

/** The body of a rejection, or null while it is not sendable: no reason chosen yet, or a note over the bound. */
export function rejectBody(
  reason: RejectReason | null,
  note: string,
): { reason: RejectReason; note?: string } | null {
  const trimmed = note.trim();
  if (reason === null || trimmed.length > REJECT_NOTE_MAX) return null;
  return trimmed === '' ? { reason } : { reason, note: trimmed };
}
