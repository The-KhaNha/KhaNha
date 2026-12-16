import type { Order } from '../../types/api';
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

/** The board's columns: the New, Preparing, Ready and Done filters (a "To accept" lane joins when P5 PR 14 lands). */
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
  const lanes: Record<LaneKey, Order[]> = { NEW: [], PREPARING: [], READY: [], COLLECTED: [] };
  for (const order of orders) {
    const lane = laneOf(order.status);
    if (lane !== null && matchesSearch(order, query)) lanes[lane].push(order);
  }
  return {
    NEW: queueOrder(lanes.NEW),
    PREPARING: queueOrder(lanes.PREPARING),
    READY: queueOrder(lanes.READY),
    COLLECTED: queueOrder(lanes.COLLECTED),
  };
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
