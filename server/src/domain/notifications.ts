import { ORDER_STATUSES, type OrderStatus } from '../types/enums';
import { formatPaise } from '../utils/money';

/**
 * Who is told what about an order (P6.3, docs/JOBS.md "Notifications"). One template per event and audience; the
 * copy lives here, in one place, ready for another language. Only events that fire today have one.
 */

/** A notification older than this, or overtaken by its order's state, is neither written nor pushed. */
export const NOTIFICATION_STALE_MINUTES = 10;

/** Live push devices one account may have; subscribing another revokes the least recently seen. */
export const MAX_PUSH_DEVICES = 10;

/**
 * How long before its pickup deadline a READY order's customer is reminded (P5.9). The reminder is queued on
 * order.ready (notification.service schedulePickupReminder); a window too short to leave a minute before it gets none.
 */
export const PICKUP_REMINDER_MINUTES = 10;

/**
 * How long after collection a customer is asked to rate the order (P7.5). Queued on order.collected
 * (notification.service scheduleReviewPrompt); sent then only if the order has no review and reviews are on for them.
 */
export const REVIEW_PROMPT_MINUTES = 30;

type Audience = 'customer' | 'store';

/** The order as a template needs it. */
export interface OrderFacts {
  id: string;
  orderNumber: number;
  pickupToken: string | null;
  storeName: string;
  storeSlug: string | null;
  /** When the order should be ready (the pickup time a WhatsApp confirmation states), and the store's timezone. */
  estimatedReadyAt: string;
  timezone: string;
  /** A pre-order (P7-B.5): its pickup, and so `estimatedReadyAt`, may be days away. */
  preorder: boolean;
  /** For a refund's notification: the refund's amount, in paise (not always whole rupees). */
  refundPaise?: number;
}

/**
 * A customer template's WhatsApp side (P7-B.3a): an approved Meta template, shared by every café's number, its body's
 * positional values, and a "View order" URL button whose suffix is the order id. English first (D13).
 */
export interface WhatsAppTemplate {
  name: string;
  params(order: OrderFacts): string[];
}

/** Meta's language code for every template, until P14 adds Hindi. */
export const WHATSAPP_TEMPLATE_LANGUAGE = 'en';

/** What a notification says, and where a tap leads (an app path, never a phone number or a pickup code). */
interface NotificationContent {
  title: string;
  body: string;
  path: string;
}

export interface OrderTemplate {
  /** Stored as the notification's `type`: the push handler finds its template again by it. */
  id: string;
  audience: Audience;
  /** The order statuses in which this is still news; any other means the order has moved on. */
  while: readonly OrderStatus[];
  /** Also sent as a Web Push to the recipient's devices (when push is on), not only kept in the inbox. */
  push: boolean;
  /** Not sent when the recipient caused the event (a customer who cancelled their own order). */
  notByRecipient?: boolean;
  /** Not sent for a pre-order: it is news for the kitchen at its cutoff (the run-closed notice), not when it is paid. */
  notForPreorder?: boolean;
  /** Sent only while the customer may still rate the order: no review yet and `reviews` on (checked when written and when pushed). */
  onlyUnreviewed?: boolean;
  render(order: OrderFacts): NotificationContent;
  /** Also sent on WhatsApp (customer templates only), when the customer's chat is linked and opted in. */
  whatsapp?: WhatsAppTemplate;
}

/** What the counter reads out: the pickup token, or the order number for an order placed before tokens. */
const orderLabel = (order: OrderFacts) => order.pickupToken ?? `#${order.orderNumber}`;

const orderPath = (order: OrderFacts) => `/orders/${order.id}`;
/** "4:35 PM" in the store's own timezone; "25 Dec, 7:30 PM" for a pre-order, whose pickup is often another day. */
const pickupTime = (order: OrderFacts) => {
  const at = new Date(order.estimatedReadyAt);
  const time = new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: order.timezone,
  })
    .format(at)
    .toUpperCase();
  if (!order.preorder) return time;
  const day = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: order.timezone,
  }).format(at);
  return `${day}, ${time}`;
};
const boardPath = (order: OrderFacts) => (order.storeSlug ? `/staff/${order.storeSlug}` : '/staff');

const TEMPLATES: readonly (OrderTemplate & { event: string })[] = [
  {
    event: 'order.placed',
    id: 'order.confirmed',
    audience: 'customer',
    while: ['PLACED', 'PREPARING'],
    // The customer is on the order page when it is placed: they come back to it from the payment page.
    push: false,
    render: (order) => ({
      title: 'Order confirmed',
      body: `${orderLabel(order)} at ${order.storeName}. We'll tell you when it's ready.`,
      path: orderPath(order),
    }),
    // "{{1}} at {{2}} is confirmed. Pick it up at about {{3}}."
    whatsapp: {
      name: 'order_confirmed',
      params: (order) => [orderLabel(order), order.storeName, pickupTime(order)],
    },
  },
  {
    event: 'order.placed',
    id: 'order.new',
    audience: 'store',
    while: ['PLACED'],
    push: true,
    notForPreorder: true,
    render: (order) => ({
      title: `New order ${orderLabel(order)}`,
      body: `${order.storeName}: start it on the board.`,
      path: boardPath(order),
    }),
  },
  // Acceptance (P5.5): with acceptance_flow on, a paid order may wait for the store instead of emitting order.placed.
  {
    event: 'order.awaiting_acceptance',
    id: 'order.to_accept',
    audience: 'store',
    while: ['AWAITING_ACCEPTANCE'],
    push: true,
    render: (order) => ({
      title: `Accept order ${orderLabel(order)}`,
      body: `${order.storeName}: accept or reject it on the board before it times out.`,
      path: boardPath(order),
    }),
  },
  {
    event: 'order.awaiting_acceptance',
    id: 'order.waiting',
    audience: 'customer',
    while: ['AWAITING_ACCEPTANCE'],
    // On the order page, as for order.confirmed.
    push: false,
    render: (order) => ({
      title: `Waiting for ${order.storeName} to confirm`,
      body: `${orderLabel(order)} is paid. If they can't make it, your money comes back automatically.`,
      path: orderPath(order),
    }),
  },
  {
    event: 'order.accepted',
    id: 'order.accepted',
    audience: 'customer',
    while: ['PLACED', 'PREPARING'],
    // The customer may have left the page while the store decided.
    push: true,
    render: (order) => ({
      title: 'Order confirmed',
      body: `${order.storeName} accepted ${orderLabel(order)}. We'll tell you when it's ready.`,
      path: orderPath(order),
    }),
    // The same approved template as order.placed: with acceptance_flow on, this is the order's confirmation.
    whatsapp: {
      name: 'order_confirmed',
      params: (order) => [orderLabel(order), order.storeName, pickupTime(order)],
    },
  },
  {
    event: 'order.rejected',
    id: 'order.rejected',
    audience: 'customer',
    while: ['REJECTED'],
    push: true,
    render: (order) => ({
      title: `Order ${orderLabel(order)} couldn't be made`,
      body: `${order.storeName} couldn't take it this time. Your refund is on its way.`,
      path: orderPath(order),
    }),
    // "{{1}} at {{2}} couldn't be made this time. Your refund is on its way."
    whatsapp: {
      name: 'order_rejected',
      params: (order) => [orderLabel(order), order.storeName],
    },
  },
  {
    event: 'order.ready',
    id: 'order.ready',
    audience: 'customer',
    while: ['READY'],
    push: true,
    render: (order) => ({
      title: `${orderLabel(order)} is ready at the counter`,
      body: `Collect it from ${order.storeName}.`,
      path: orderPath(order),
    }),
    // "{{1}} is ready at the counter of {{2}}."
    whatsapp: { name: 'order_ready', params: (order) => [orderLabel(order), order.storeName] },
  },
  // The promise (P5.9): detect_sla_breaches flags an order past its promise and grace; the customer may then cancel for
  // a full refund whatever the policy says.
  {
    event: 'order.sla_breached',
    id: 'order.late',
    audience: 'customer',
    while: ['PLACED', 'PREPARING'],
    push: true,
    render: (order) => ({
      title: `${orderLabel(order)} is running late`,
      body: `${order.storeName} is behind. Cancel for a full refund, or keep waiting.`,
      path: orderPath(order),
    }),
  },
  // A pre-order (P7-B.5): remind_order_window_pickups emits it once per run, pickup_reminder_minutes before the pickup
  // starts. The order's promised time is its pickup's start (confirm_payment).
  {
    event: 'order.pickup_soon',
    id: 'preorder.pickup_soon',
    audience: 'customer',
    while: ['PLACED', 'PREPARING', 'READY'],
    push: true,
    render: (order) => ({
      title: `${orderLabel(order)}: pickup from ${pickupTime(order)}`,
      body: `Pickup for your pre-order at ${order.storeName} is from ${pickupTime(order)}.`,
      path: orderPath(order),
    }),
  },
  // A pre-order's run was moved (change_order_window_run, P7-B PR 14b): the new pickup, and a free cancel until it
  // starts. The order's times moved with the run, so the time read here is the new one.
  {
    event: 'order.pickup_moved',
    id: 'preorder.pickup_moved',
    audience: 'customer',
    while: ['PLACED', 'PREPARING'],
    push: true,
    render: (order) => ({
      title: `${orderLabel(order)}: pickup moved to ${pickupTime(order)}`,
      body: `${order.storeName} moved your pre-order's pickup. You can cancel it for a full refund until then.`,
      path: orderPath(order),
    }),
  },
  // A ready one only hears the new time: no cancel path takes a ready order, so offering one would be a false promise.
  {
    event: 'order.pickup_moved',
    id: 'preorder.pickup_moved_ready',
    audience: 'customer',
    while: ['READY'],
    push: true,
    render: (order) => ({
      title: `${orderLabel(order)}: pickup moved to ${pickupTime(order)}`,
      body: `${order.storeName} moved your pre-order's pickup. It is ready: collect it from then.`,
      path: orderPath(order),
    }),
  },
  // Queued by schedulePickupReminder, not emitted: it arrives PICKUP_REMINDER_MINUTES before the window ends.
  {
    event: 'pickup.reminder',
    id: 'pickup.reminder',
    audience: 'customer',
    while: ['READY'],
    push: true,
    render: (order) => ({
      title: `${orderLabel(order)} is still waiting for you`,
      // No fixed interval: a late queue read can deliver it after its moment, and the push must not promise time left.
      body: `Collect it from ${order.storeName} soon: its pickup time is nearly over.`,
      path: orderPath(order),
    }),
  },
  // Queued by scheduleReviewPrompt, not emitted: it arrives REVIEW_PROMPT_MINUTES after collection.
  {
    event: 'review.prompt',
    id: 'review.prompt',
    audience: 'customer',
    while: ['COLLECTED'],
    push: true,
    onlyUnreviewed: true,
    render: (order) => ({
      title: 'How was your order?',
      body: `Rate ${order.storeName}: a tap on the stars helps other students choose.`,
      path: orderPath(order),
    }),
  },
  {
    event: 'order.expired',
    id: 'order.expired',
    audience: 'customer',
    while: ['EXPIRED'],
    push: true,
    render: (order) => ({
      title: `${orderLabel(order)} wasn't collected`,
      // Says nothing of payment: an order paid at the counter expires too (the order page says when the café was paid).
      body: `Its pickup time at ${order.storeName} is over. On your way? Talk to them at the counter.`,
      path: orderPath(order),
    }),
  },
  {
    event: 'order.cancelled',
    id: 'order.cancelled',
    audience: 'customer',
    while: ['CANCELLED'],
    push: true,
    notByRecipient: true,
    render: (order) => ({
      title: `Order ${orderLabel(order)} cancelled`,
      body: `${order.storeName} couldn't make it this time.`,
      path: orderPath(order),
    }),
    // "Order {{1}} at {{2}} was cancelled."
    whatsapp: { name: 'order_cancelled', params: (order) => [orderLabel(order), order.storeName] },
  },
  {
    event: 'refund.processed',
    id: 'refund.processed',
    audience: 'customer',
    // Money back is news whatever the order did since.
    while: ORDER_STATUSES,
    push: true,
    render: (order) => ({
      title: `${formatPaise(order.refundPaise ?? 0)} refunded`,
      // Never a fixed time: banks differ (roadmap P5.7, customer copy).
      body: `For order ${orderLabel(order)} at ${order.storeName}. UPI refunds usually arrive within a day; bank times vary.`,
      path: orderPath(order),
    }),
  },
];

/** The templates an event type raises; none for an event nobody is told about. */
export function templatesFor(eventType: string): readonly OrderTemplate[] {
  return TEMPLATES.filter((template) => template.event === eventType);
}

export function templateById(id: string): OrderTemplate | undefined {
  return TEMPLATES.find((template) => template.id === id);
}

/** The complaint as a template needs it (P7-B.7); never the customer's words. */
export interface ComplaintFacts {
  /** The order it is about, as the counter calls it. */
  order: { id: string; label: string } | null;
  store: { name: string; slug: string } | null;
  status: string;
  /** The status it was opened with, from the event: one escalated since has an event of its own. */
  openedAs?: string;
  resolution: string | null;
}

type ComplaintAudience = 'customer' | 'managers' | 'admins';

interface ComplaintTemplate {
  event: string;
  id: string;
  audience: ComplaintAudience;
  /** Not news any more once the complaint has moved on from what the event said. */
  when?: (complaint: ComplaintFacts) => boolean;
  render(complaint: ComplaintFacts): NotificationContent;
}

const aboutOrder = ({ order }: ComplaintFacts) => (order ? ` about order ${order.label}` : '');
const isOpen = ({ status }: ComplaintFacts) => status === 'OPEN';
const isEscalated = ({ status, openedAs = 'ESCALATED' }: ComplaintFacts) =>
  status === 'ESCALATED' && openedAs === 'ESCALATED';
const customerPath = ({ order }: ComplaintFacts) => (order ? `/orders/${order.id}` : '/policies');
const complaintsPath = ({ store }: ComplaintFacts) =>
  store ? `/staff/${store.slug}/manage/complaints` : '/staff';

const answered = (event: string): ComplaintTemplate => ({
  event,
  id: 'complaint.answered',
  audience: 'customer',
  render: (complaint) => ({
    title:
      complaint.resolution === 'PUT_RIGHT'
        ? 'Your complaint was upheld'
        : 'Your complaint was answered',
    body: `There is an answer to your complaint${aboutOrder(complaint)}. Tap to read it.`,
    path: customerPath(complaint),
  }),
});
const forAdmins = (event: string): ComplaintTemplate => ({
  event,
  id: 'complaint.admin',
  audience: 'admins',
  when: isEscalated,
  render: (complaint) => ({
    title: 'A complaint needs you',
    body: `A complaint${aboutOrder(complaint)}${complaint.store ? ` at ${complaint.store.name}` : ''} is waiting for an admin.`,
    path: '/admin',
  }),
});

/**
 * Who is told what about a complaint. Kept in the inbox only, never pushed, and never stale: the store has 48 hours and
 * the platform 30 days, so one written while the worker was down is still news. Within an event the order matters: a
 * person gets one row per event, the first that reaches them, so whoever must act is told that (an admin who also runs the
 * store, a manager who complained).
 */
const COMPLAINT_TEMPLATES: readonly ComplaintTemplate[] = [
  forAdmins('complaint.opened'),
  {
    event: 'complaint.opened',
    id: 'complaint.new',
    audience: 'managers',
    when: isOpen,
    render: (complaint) => ({
      title: 'A customer reported a problem',
      body: `A complaint${aboutOrder(complaint)} at ${complaint.store?.name ?? 'your store'}. Please answer within 48 hours.`,
      path: complaintsPath(complaint),
    }),
  },
  {
    event: 'complaint.opened',
    id: 'complaint.acknowledged',
    audience: 'customer',
    render: (complaint) => ({
      title: 'We have your complaint',
      body: `Your complaint${aboutOrder(complaint)} was received. You will get an answer here.`,
      path: customerPath(complaint),
    }),
  },
  forAdmins('complaint.escalated'),
  {
    event: 'complaint.escalated',
    id: 'complaint.escalated',
    audience: 'managers',
    when: isEscalated,
    render: (complaint) => ({
      title: 'A complaint went to the platform',
      body: `The complaint${aboutOrder(complaint)} is now with an admin.`,
      path: complaintsPath(complaint),
    }),
  },
  answered('complaint.decided'),
  answered('complaint.resolved'),
  {
    event: 'complaint.overdue',
    id: 'complaint.overdue',
    audience: 'admins',
    when: ({ status }) => status !== 'RESOLVED',
    render: (complaint) => ({
      title: 'A complaint is almost 30 days old',
      body: `The complaint${aboutOrder(complaint)} must be answered within 30 days of when it was made.`,
      path: '/admin',
    }),
  },
];

/**
 * Every event type this worker has a template for: what it advertises in its heartbeat, so a database job that emits
 * one waits until a worker that can tell people about it is running (utils/heartbeat.ts).
 */
export function handledEventTypes(): string[] {
  return [
    ...new Set([
      ...[...TEMPLATES, ...COMPLAINT_TEMPLATES].map((template) => template.event),
      RUN_CLOSED_EVENT,
    ]),
  ].sort();
}

/** A pre-order's run reached its cutoff with orders in it (close_order_window_runs): its store is told (P7-B.5). */
export const RUN_CLOSED_EVENT = 'order_window.closed';

/** The store's notice for a closed run, from the event's own payload: the run is not read again. */
export function runClosedNotice(
  run: { name: string; orders: number; pickupFrom: string },
  store: { slug: string; timezone: string },
): NotificationContent {
  const time = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: store.timezone,
  })
    .format(new Date(run.pickupFrom))
    .replace(/am|pm/, (m) => m.toUpperCase());
  return {
    title: `${run.name} has closed`,
    body: `${run.orders} ${run.orders === 1 ? 'order' : 'orders'} to make for ${time}. The prep list is on the board.`,
    path: `/staff/${store.slug}`,
  };
}

/** What a complaint's event tells whom, as the complaint stands now. */
export function complaintNotices(
  eventType: string,
  complaint: ComplaintFacts,
): { id: string; audience: ComplaintAudience; content: NotificationContent }[] {
  return COMPLAINT_TEMPLATES.filter(
    ({ event, when }) => event === eventType && (when?.(complaint) ?? true),
  ).map(({ id, audience, render }) => ({ id, audience, content: render(complaint) }));
}

/** Seconds left before a notification about an event at `occurredAt` goes stale; 0 or less once it has. */
export function freshSecondsLeft(occurredAt: string, now: number): number {
  return NOTIFICATION_STALE_MINUTES * 60 - Math.floor((now - Date.parse(occurredAt)) / 1000);
}

/** Why a notification is no longer worth sending, or null when it is. */
export function quietReason(
  template: Pick<OrderTemplate, 'while'>,
  { occurredAt, status, now }: { occurredAt: string; status: OrderStatus; now: number },
): 'stale' | 'overtaken' | null {
  if (freshSecondsLeft(occurredAt, now) <= 0) return 'stale';
  if (!template.while.includes(status)) return 'overtaken';
  return null;
}

/**
 * Where a push may go: the browsers' own push services. A stored endpoint is a URL the server will call, so anything
 * else (another host, plain http, a port, an address inside our network) is refused when it is posted and again
 * before every send.
 */
export const PUSH_SERVICE_HOSTS: readonly string[] = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
];
export const PUSH_SERVICE_HOST_SUFFIXES: readonly string[] = [
  '.notify.windows.com',
  '.push.apple.com',
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname;
  return (
    PUSH_SERVICE_HOSTS.includes(host) ||
    PUSH_SERVICE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}

/**
 * RFC 8030's Topic: at most 32 characters of the URL-safe Base64 alphabet. A retried push carries the same one, so
 * the push service replaces the first instead of showing two.
 */
export const pushTopic = (notificationId: string) => notificationId.replaceAll('-', '');
