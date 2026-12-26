import { ORDER_STATUSES, type OrderStatus } from '../types/enums';

/** Who makes a move: staff at the order's store, the customer who placed it, or the system (a payment, a deadline). */
export type OrderActor = 'STAFF' | 'CUSTOMER' | 'SYSTEM';

/**
 * The order lifecycle (P5.2; the diagram in docs/ARCHITECTURE.md "Order lifecycle"): for each state, the states it may
 * move to and who may make each move. A state with no exits is terminal. The single source of truth for every
 * transition; the SQL functions that move an order take their allowed sources from here.
 */
export const ORDER_MACHINE: Record<
  OrderStatus,
  Partial<Record<OrderStatus, readonly OrderActor[]>>
> = {
  PENDING_PAYMENT: {
    PLACED: ['SYSTEM'],
    AWAITING_ACCEPTANCE: ['SYSTEM'],
    ABANDONED: ['CUSTOMER', 'SYSTEM'],
  },
  // A payment that lands after the hold was let go: placed if the stock is still there, refunded if not.
  ABANDONED: { PLACED: ['SYSTEM'], AWAITING_ACCEPTANCE: ['SYSTEM'], REJECTED: ['SYSTEM'] },
  AWAITING_ACCEPTANCE: {
    PLACED: ['STAFF'],
    REJECTED: ['STAFF', 'SYSTEM'],
    CANCELLED: ['CUSTOMER'],
  },
  PLACED: { PREPARING: ['STAFF'], CANCELLED: ['STAFF', 'CUSTOMER'] },
  PREPARING: { READY: ['STAFF'], CANCELLED: ['STAFF', 'CUSTOMER'] },
  READY: { COLLECTED: ['STAFF'], EXPIRED: ['SYSTEM'] },
  EXPIRED: { COLLECTED: ['STAFF'] },
  COLLECTED: {},
  CANCELLED: {},
  REJECTED: {},
};

/** Every state `actor` may move an order to `target` from. */
export function sourcesOf(target: OrderStatus, actor: OrderActor): OrderStatus[] {
  return ORDER_STATUSES.filter((from) => ORDER_MACHINE[from][target]?.includes(actor));
}

/** Every state `actor` may move an order in `from` to. */
export function exitsOf(from: OrderStatus, actor: OrderActor): OrderStatus[] {
  return ORDER_STATUSES.filter((to) => ORDER_MACHINE[from][to]?.includes(actor));
}

/** States with nowhere left to go. */
export const TERMINAL_STATUSES = ORDER_STATUSES.filter(
  (s) => Object.keys(ORDER_MACHINE[s]).length === 0,
);

/**
 * Never listed, not on a staff board and not in a customer's history: an order not yet paid, or let go unpaid. Only
 * its owner reaches one, by id, from the checkout they started.
 */
export const HIDDEN_STATUSES: readonly OrderStatus[] = ['PENDING_PAYMENT', 'ABANDONED'];

/** The states the lists show. */
export const LISTED_STATUSES = ORDER_STATUSES.filter((s) => !HIDDEN_STATUSES.includes(s));

/**
 * The store's live work: listed and not over. An expired order still has an exit (a late collection), but its pickup
 * window has ended, so it is listed with the finished ones.
 */
export const ACTIVE_STATUSES = LISTED_STATUSES.filter(
  (s) => !TERMINAL_STATUSES.includes(s) && s !== 'EXPIRED',
);

/** The paid orders a pre-order run cooks, and the ones its count shows: listed, and neither cancelled nor rejected. */
export const COOKED_STATUSES = LISTED_STATUSES.filter((s) => s !== 'CANCELLED' && s !== 'REJECTED');

/** Listed and over: a store's finished orders. */
export const FINISHED_STATUSES = LISTED_STATUSES.filter((s) => !ACTIVE_STATUSES.includes(s));

/** An order's status as staff read it in a sentence ("Order #1007 is cancelled"), never the enum's spelling. */
export const STATUS_WORDS: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'waiting for payment',
  ABANDONED: 'abandoned',
  AWAITING_ACCEPTANCE: 'waiting for the café',
  PLACED: 'new',
  PREPARING: 'being prepared',
  READY: 'ready',
  COLLECTED: 'collected',
  CANCELLED: 'cancelled',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
};

/** What moving an order to a status is called ("cannot be started"). */
export const MOVE_WORDS: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'put back to waiting for payment',
  ABANDONED: 'abandoned',
  AWAITING_ACCEPTANCE: 'sent to the café',
  PLACED: 'accepted',
  PREPARING: 'started',
  READY: 'marked ready',
  COLLECTED: 'marked collected',
  CANCELLED: 'cancelled',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
};

/** The 409 a refused move answers: "Order #1007 is cancelled, so it cannot be rejected." */
export const refusedMoveMessage = (orderNumber: number, current: OrderStatus, next: OrderStatus) =>
  `Order #${String(orderNumber)} is ${STATUS_WORDS[current]}, so it cannot be ${MOVE_WORDS[next]}.`;
