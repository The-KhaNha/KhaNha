import { ORDER_STATUSES, type OrderStatus } from '../types/enums';
import { formatPaise } from '../utils/money';

/**
 * Who is told what about an order (P6.3, docs/JOBS.md "Notifications"). One template per event and audience; the
 * copy lives here, in one place, ready for another language. Only events that fire today have one: acceptance,
 * rejection, the SLA, the pickup reminder and expiry come with the P5 PRs that emit them.
 */

/** A notification older than this, or overtaken by its order's state, is neither written nor pushed. */
export const NOTIFICATION_STALE_MINUTES = 10;

/** Live push devices one account may have; subscribing another revokes the least recently seen. */
export const MAX_PUSH_DEVICES = 10;

type Audience = 'customer' | 'store';

/** The order as a template needs it. */
export interface OrderFacts {
  id: string;
  orderNumber: number;
  pickupToken: string | null;
  storeName: string;
  storeSlug: string | null;
  /** For a refund's notification: the refund's amount, in paise (not always whole rupees). */
  refundPaise?: number;
}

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
  render(order: OrderFacts): NotificationContent;
}

/** What the counter reads out: the pickup token, or the order number for an order placed before tokens. */
const orderLabel = (order: OrderFacts) => order.pickupToken ?? `#${order.orderNumber}`;

const orderPath = (order: OrderFacts) => `/orders/${order.id}`;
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
  },
  {
    event: 'order.placed',
    id: 'order.new',
    audience: 'store',
    while: ['PLACED'],
    push: true,
    render: (order) => ({
      title: `New order ${orderLabel(order)}`,
      body: `${order.storeName}: start it on the board.`,
      path: boardPath(order),
    }),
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
