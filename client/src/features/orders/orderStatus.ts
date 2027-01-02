import {
  ChefHat,
  CircleCheck,
  CircleSlash,
  CircleX,
  Hourglass,
  LoaderCircle,
  PackageCheck,
  ReceiptText,
  TimerOff,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { tr } from '../../lib/i18n';
import type { Order, OrderStatus, OrderTimelineEntry } from '../../types/api';

/** The happy path, in order. CANCELLED sits outside the flow. */
export const ORDER_STEPS: readonly OrderStatus[] = ['PLACED', 'PREPARING', 'READY', 'COLLECTED'];

/**
 * Nothing left for the customer to wait for, so polling stops. An expired order may still be collected late and an
 * abandoned one paid late; the PRs that write those states (P5 PRs 12, 19) decide whether their pages keep polling.
 */
export const TERMINAL_STATUSES: readonly OrderStatus[] = [
  'COLLECTED',
  'CANCELLED',
  'REJECTED',
  'EXPIRED',
  'ABANDONED',
];

/** Never listed (the server leaves them out): an order not paid yet, or let go unpaid. */
export const HIDDEN_STATUSES: readonly OrderStatus[] = ['PENDING_PAYMENT', 'ABANDONED'];

export interface StatusMeta {
  /** Short label for badges and staff filters. */
  label: string;
  /** Headline shown to the customer on the tracking page. */
  customerTitle: string;
  /** Supporting line shown to the customer. */
  customerCopy: string;
  icon: LucideIcon;
  /** Badge classes: tinted background + text colour (all pairs meet AA). */
  badgeClass: string;
  /** Solid fill (dots, active tracker step, strip icon disc). */
  fillClass: string;
  /** Icon/text colour that sits on `fillClass` (gold needs ink, everything else white). */
  onFillClass: string;
  /** 4px left rail on staff cards. */
  railClass: string;
  /** The pulse-soft ring colour around the active tracker step: a `var(--color-*)`, so it follows the dark scheme. */
  pulseColor: string;
  /** The next status on the happy path, if any. */
  next: OrderStatus | null;
  /** Label for the staff's single primary action. */
  actionLabel: string | null;
  /** Whether staff may cancel from this status. */
  canCancel: boolean;
}

/*
 * Colour system: PLACED = paprika, PREPARING = saffron gold, READY = basil green,
 * COLLECTED = warm neutral, CANCELLED = cool slate (red never means "cancelled" in a red brand).
 */
export const STATUS_META: Record<OrderStatus, StatusMeta> = {
  PLACED: {
    label: tr('Placed'),
    customerTitle: 'Order received',
    customerCopy: "We've got your order. The kitchen will pick it up shortly.",
    icon: ReceiptText,
    badgeClass: 'bg-brand-50 text-brand-700',
    fillClass: 'bg-brand-500',
    onFillClass: 'text-white',
    railClass: 'bg-brand-500',
    pulseColor: 'var(--color-brand-500)',
    next: 'PREPARING',
    actionLabel: tr('Start Preparing'),
    canCancel: true,
  },
  PREPARING: {
    label: tr('Preparing'),
    customerTitle: 'Being prepared',
    customerCopy: 'Your order is being made fresh right now.',
    icon: ChefHat,
    badgeClass: 'bg-gold-50 text-gold-700',
    fillClass: 'bg-gold-500',
    onFillClass: 'text-ink',
    railClass: 'bg-gold-500',
    pulseColor: 'var(--color-gold-500)',
    next: 'READY',
    actionLabel: tr('Mark Ready'),
    canCancel: true,
  },
  READY: {
    label: tr('Ready'),
    customerTitle: 'Ready for pickup',
    customerCopy: 'Head to the pickup counter and tell the staff your order number.',
    icon: PackageCheck,
    badgeClass: 'bg-success-50 text-success-700',
    fillClass: 'bg-success-500',
    onFillClass: 'text-white',
    railClass: 'bg-success-500',
    pulseColor: 'var(--color-success-500)',
    next: 'COLLECTED',
    actionLabel: tr('Mark Collected'),
    canCancel: false,
  },
  COLLECTED: {
    label: tr('Collected'),
    customerTitle: 'Collected',
    customerCopy: 'Collected. Enjoy your order!',
    icon: CircleCheck,
    badgeClass: 'bg-surface-2 text-collected-700',
    fillClass: 'bg-collected-500',
    onFillClass: 'text-white',
    railClass: 'bg-collected-500',
    pulseColor: 'var(--color-collected-500)',
    next: null,
    actionLabel: null,
    canCancel: false,
  },
  CANCELLED: {
    label: tr('Cancelled'),
    customerTitle: 'Cancelled',
    customerCopy: "This order was cancelled. You weren't charged for anything else.",
    icon: CircleX,
    badgeClass: 'bg-cancel-50 text-cancel-700',
    fillClass: 'bg-cancel-500',
    onFillClass: 'text-white',
    railClass: 'bg-cancel-500',
    pulseColor: 'var(--color-cancel-500)',
    next: null,
    actionLabel: null,
    canCancel: false,
  },
  // The payment lifecycle's states (P5). No staff action yet: the PRs that write them add their moves.
  PENDING_PAYMENT: {
    label: tr('Awaiting payment'),
    customerTitle: 'Waiting for your payment',
    customerCopy: 'Finish paying in your UPI app. Your items are held for a few minutes.',
    icon: Wallet,
    badgeClass: 'bg-gold-50 text-gold-700',
    fillClass: 'bg-gold-500',
    onFillClass: 'text-ink',
    railClass: 'bg-gold-500',
    pulseColor: 'var(--color-gold-500)',
    next: null,
    actionLabel: null,
    canCancel: false,
  },
  AWAITING_ACCEPTANCE: {
    label: tr('Awaiting café'),
    customerTitle: 'Waiting for the café',
    customerCopy: "You've paid. The café is confirming it can make your order.",
    icon: Hourglass,
    badgeClass: 'bg-brand-50 text-brand-700',
    fillClass: 'bg-brand-500',
    onFillClass: 'text-white',
    railClass: 'bg-brand-500',
    pulseColor: 'var(--color-brand-500)',
    next: null,
    actionLabel: null,
    canCancel: false,
  },
  REJECTED: {
    label: tr('Rejected'),
    customerTitle: "The café couldn't take this order",
    customerCopy: "You'll get a full refund to the account you paid from.",
    icon: CircleX,
    badgeClass: 'bg-cancel-50 text-cancel-700',
    fillClass: 'bg-cancel-500',
    onFillClass: 'text-white',
    railClass: 'bg-cancel-500',
    pulseColor: 'var(--color-cancel-500)',
    next: null,
    actionLabel: null,
    canCancel: false,
  },
  EXPIRED: {
    label: tr('Not collected'),
    customerTitle: 'Pickup time is over',
    // An order paid at the counter expires too; customerCopyFor adds the payment line only when one was paid.
    customerCopy: "Not collected. If you're on your way, talk to the café.",
    icon: TimerOff,
    badgeClass: 'bg-surface-2 text-collected-700',
    fillClass: 'bg-collected-500',
    onFillClass: 'text-white',
    railClass: 'bg-collected-500',
    pulseColor: 'var(--color-collected-500)',
    // The café may still hand it over late (P5.9): the board's collect command is accepted from EXPIRED.
    next: 'COLLECTED',
    actionLabel: tr('Collected late'),
    canCancel: false,
  },
  ABANDONED: {
    label: tr('Not paid'),
    customerTitle: "Payment didn't go through",
    customerCopy:
      "We didn't get your payment, so the order wasn't placed. If money left your account, it comes back automatically.",
    icon: CircleSlash,
    badgeClass: 'bg-cancel-50 text-cancel-700',
    fillClass: 'bg-cancel-500',
    onFillClass: 'text-white',
    railClass: 'bg-cancel-500',
    pulseColor: 'var(--color-cancel-500)',
    next: null,
    actionLabel: null,
    canCancel: false,
  },
};

/**
 * Shown for a status this build does not know yet (a newer server added one). Neutral, with no staff action, so an
 * old tab degrades to "Updating…" instead of crashing on an undefined lookup.
 */
export const FALLBACK_STATUS_META: StatusMeta = {
  label: tr('Updating…'),
  customerTitle: 'Updating…',
  customerCopy: 'Refresh the page to see the latest status of your order.',
  icon: LoaderCircle,
  badgeClass: 'bg-surface-2 text-muted',
  fillClass: 'bg-line',
  onFillClass: 'text-ink',
  railClass: 'bg-line',
  pulseColor: 'var(--color-collected-500)',
  next: null,
  actionLabel: null,
  canCancel: false,
};

/** The display rules for a status; every read goes through here so an unknown status gets the fallback. */
export function statusMeta(status: string): StatusMeta {
  return Object.hasOwn(STATUS_META, status)
    ? STATUS_META[status as OrderStatus]
    : FALLBACK_STATUS_META;
}

/** A tile is narrow: its button says the step in a word. The opened order keeps the full label. */
const TILE_ACTION_LABEL: Partial<Record<OrderStatus, string>> = {
  PLACED: tr('Start'),
  PREPARING: tr('Ready'),
  READY: tr('Hand over'),
};

export function tileActionLabel(status: OrderStatus): string | null {
  return TILE_ACTION_LABEL[status] ?? statusMeta(status).actionLabel;
}

export function isTerminal(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Whether the customer's page keeps polling it: a live order, or an EXPIRED one the café may still hand over late. */
export function isWatched(status: OrderStatus): boolean {
  return !isTerminal(status) || status === 'EXPIRED';
}

export function isActive(status: OrderStatus): boolean {
  return !isTerminal(status);
}

/** Index of the status within the happy path, or -1 for CANCELLED. */
export function stepIndex(status: OrderStatus): number {
  return ORDER_STEPS.indexOf(status);
}

/** Staff dashboard filter tabs. */
export type StaffFilterKey = 'ALL' | 'ACCEPT' | 'NEW' | 'PREPARING' | 'READY' | 'COLLECTED';

export interface StaffFilter {
  key: StaffFilterKey;
  label: string;
  /** null = every order */
  statuses: readonly OrderStatus[] | null;
}

export const STAFF_FILTERS: readonly StaffFilter[] = [
  { key: 'ALL', label: tr('All'), statuses: null },
  // Paid orders the store has not answered yet (P5.5): first, because each one runs a clock.
  { key: 'ACCEPT', label: tr('To accept'), statuses: ['AWAITING_ACCEPTANCE'] },
  { key: 'NEW', label: tr('New'), statuses: ['PLACED'] },
  { key: 'PREPARING', label: tr('Preparing'), statuses: ['PREPARING'] },
  { key: 'READY', label: tr('Ready'), statuses: ['READY'] },
  // Finished orders: collected, cancelled, rejected and not collected together, so the tab is "Done".
  {
    key: 'COLLECTED',
    label: tr('Done'),
    statuses: ['COLLECTED', 'CANCELLED', 'REJECTED', 'EXPIRED'],
  },
];

/** A hidden status matches no tab, "All" included. */
export function matchesFilter(status: OrderStatus, filter: StaffFilter): boolean {
  if (HIDDEN_STATUSES.includes(status)) return false;
  return filter.statuses === null || filter.statuses.includes(status);
}

/**
 * The customer pays at the counter: the order has no online payment (none is taken yet, docs/PAYMENTS.md) and is
 * still open. An online checkout attaches a payment, so its orders never answer true.
 */
export function paysAtCounter(order: Pick<Order, 'status' | 'payment'>): boolean {
  return (
    order.payment === null && isActive(order.status) && !HIDDEN_STATUSES.includes(order.status)
  );
}

/**
 * "To pay at pickup" while a counter payment is due; "Total paid" only when an online payment landed and stayed
 * (paid, neither cancelled nor rejected); else "Total". A collected counter order is "Total": the app never records
 * whether the counter took the money.
 */
export function amountLabel(order: Pick<Order, 'status' | 'paymentStatus' | 'payment'>): string {
  if (paysAtCounter(order)) return tr('To pay at pickup');
  return order.payment !== null &&
    order.paymentStatus === 'PAID' &&
    order.status !== 'CANCELLED' &&
    order.status !== 'REJECTED'
    ? tr('Total paid')
    : tr('Total');
}

interface TimelineLabel {
  label: string;
  iso: string;
  /** A pre-order's pickup window (P7-B.5): it ends here, and `iso` may be days away, so its day is shown. */
  until?: string;
}

/** The one time that matters now: the ETA while it's being made, when it became ready, when it was collected. */
export function timelineLabel(
  order: Pick<Order, 'status' | 'estimatedReadyAt' | 'updatedAt' | 'createdAt'> &
    Partial<Pick<Order, 'readyAt' | 'preorder'>> & { timeline?: OrderTimelineEntry[] },
): TimelineLabel {
  switch (order.status) {
    case 'PENDING_PAYMENT':
    case 'ABANDONED':
      // Not placed and not promised until it is paid: an ETA here read as a promise the café never made.
      return { label: tr('Started'), iso: order.createdAt };
    case 'READY':
      // readyAt is when it was marked READY; updatedAt moves on with anything after (a wrong pickup code, a backfill).
      // An order from before P5.9 has none.
      return { label: tr('Ready since'), iso: order.readyAt ?? order.updatedAt };
    case 'COLLECTED':
      return { label: tr('Collected'), iso: order.updatedAt };
    case 'CANCELLED':
    case 'REJECTED':
    case 'EXPIRED':
      // Finished without being made: no "Ready by" for an order that will never be ready.
      return { label: tr('Placed'), iso: placedAt(order) };
    default:
      // A pre-order is collected in its run's window, not after a wait from now.
      return order.preorder
        ? { label: tr('Pickup'), iso: order.preorder.pickupFrom, until: order.preorder.pickupUntil }
        : { label: tr('Ready by about'), iso: order.estimatedReadyAt };
  }
}

/**
 * An order still to be made that the server found late (past its promise and the store's grace): the board's "Late"
 * badge and the customer's full-refund cancel. The server decides (`slaBreachedAt`), never this phone's clock.
 */
export function isLate(order: Pick<Order, 'status' | 'slaBreachedAt'>): boolean {
  // Truthy, not `!== null`: an older API sends no field at all, which is not a breach.
  return (
    (order.status === 'PLACED' || order.status === 'PREPARING') && Boolean(order.slaBreachedAt)
  );
}

/** The timeline's words, for the customer's page and the board's sheet; `by` is added where it is known. */
export const TIMELINE_LABEL: Record<OrderTimelineEntry['type'], string> = {
  placed: tr('Placed'),
  awaiting_acceptance: tr('Waiting for the café'),
  accepted: tr('Accepted'),
  rejected: tr('Rejected'),
  preparing: tr('Being prepared'),
  ready: tr('Ready for pickup'),
  collected: tr('Collected'),
  cancelled: tr('Cancelled'),
};

/**
 * What to list as the order's history: its events, or, for an order older than the 30 days events are kept (an
 * empty timeline), the one moment the order itself stores.
 */
export function timelineEntries(
  order: Pick<Order, 'createdAt'> &
    Partial<Pick<Order, 'status'>> & { timeline?: OrderTimelineEntry[] },
): OrderTimelineEntry[] {
  if (order.timeline && order.timeline.length > 0) return order.timeline;
  // A checkout never paid was never placed: inventing the line would say otherwise.
  if (order.status === 'PENDING_PAYMENT' || order.status === 'ABANDONED') return [];
  return [{ type: 'placed', at: order.createdAt, by: 'system' }];
}

/**
 * When the order was placed: its timeline's first "placed" or "awaiting_acceptance" moment (the payment's
 * confirmation; which one depends on the store's acceptance flow), else when the checkout started (an order older than the events kept). The page's foot and the timeline then agree.
 */
export function placedAt(
  order: Pick<Order, 'createdAt'> & { timeline?: OrderTimelineEntry[] },
): string {
  const paid = order.timeline?.find((e) => e.type === 'placed' || e.type === 'awaiting_acceptance');
  return paid?.at ?? order.createdAt;
}
