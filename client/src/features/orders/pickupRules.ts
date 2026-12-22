import { formatPrice, formatTime } from '../../lib/format';
import { interpolate, type Translate } from '../../lib/i18n';
import type { Order, Refund } from '../../types/api';
import { isLate, statusMeta } from './orderStatus';

/** What an order is called at the counter: its pickup token (482; A-017 before December 2026), or `#number` for an order placed before tokens. */
export function pickupHeadline(order: Pick<Order, 'orderNumber' | 'pickup'>): string {
  return order.pickup?.token ?? `#${order.orderNumber}`;
}

/** A heading for an order: the token alone, or "Order #17" for one placed before tokens. */
export function orderTitle(order: Pick<Order, 'orderNumber' | 'pickup'>): string {
  return order.pickup ? order.pickup.token : `Order #${order.orderNumber}`;
}

/** The order number as a quiet support reference ("Order #17"); null when it already is the headline. */
export function orderNumberRef(
  order: Pick<Order, 'orderNumber' | 'pickup'>,
  t: Translate = interpolate,
): string | null {
  return order.pickup ? t('Order #{number}', { number: order.orderNumber }) : null;
}

/** Six digits in pairs (the code 123456 reads 12-34-56): easier to read out and to copy at a counter. */
export function codeInPairs(code: string): string {
  return code.replace(/(\d{2})(?=\d)/g, '$1 ');
}

const SIX_DIGITS = /^\d{6}$/;
/** The QR payload the customer's card encodes: `fp1:<orderId>:<code>`. */
const QR_PAYLOAD = /^fp1:[\w-]+:\d{6}$/;

/** True for a complete typed code. Spaces are ignored, so a code pasted in pairs works. */
export function isCompleteCode(typed: string): boolean {
  return SIX_DIGITS.test(typed.replace(/\s+/g, ''));
}

/** Keeps digits only, at most six: what the code field holds. */
export function cleanCodeInput(typed: string): string {
  return typed.replace(/\D/g, '').slice(0, 6);
}

/** The code a scan holds: the six digits when the QR is ours, null for any other QR (the camera keeps looking). */
export function codeFromScan(text: string): { payload: string; code: string } | null {
  const trimmed = text.trim();
  return QR_PAYLOAD.test(trimmed) ? { payload: trimmed, code: trimmed.slice(-6) } : null;
}

/** One refund as the reader sees it (P5.7): where it stands and how much, e.g. "Refunded · ₹120". Staff pass `t`. */
export function describeRefund(refund: Refund, t: Translate = interpolate): string {
  const amount = formatPrice(refund.amountPaise / 100);
  switch (refund.state) {
    case 'REQUESTED':
      return t('Refund started · {amount}', { amount });
    case 'PROCESSING':
      return t('Refund on its way · {amount}', { amount });
    case 'PROCESSED':
      return t('Refunded · {amount}', { amount });
    case 'MANUAL_REVIEW':
      return t('Refund being checked · {amount}', { amount });
  }
}

/** The store's reason on a rejected order, in the customer's words. */
const REJECT_REASON_WORDS: Record<
  Exclude<NonNullable<Order['statusReason']>, 'CUSTOMER_CANCELLED'>,
  string
> = {
  OUT_OF_STOCK: 'Out of stock',
  TOO_BUSY: 'Too busy right now',
  CLOSING: 'Closing soon',
  OTHER: "Couldn't be made",
  ACCEPTANCE_TIMEOUT: "Didn't confirm in time",
};

/** Whole seconds until `iso` (never below 0): the countdown stops at 0:00. */
export function secondsLeft(iso: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
}

/** 151 seconds as "2:31". */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** What the customer reads while the store has not answered yet; `left` is the seconds to its deadline, if known. */
export function awaitingCopy(storeName: string, left: number | null): string {
  const time = left === null ? '' : ` (${formatCountdown(left)} left)`;
  return `Waiting for ${storeName} to confirm${time}… you get a full refund automatically if they can't`;
}

/**
 * The status copy for this order: a cancelled order that was paid says its money is coming back, never that nothing
 * was charged (the CANCELLED copy is for an order cancelled before payment existed); a rejected one says why.
 */
export function customerCopyFor(
  order: Pick<Order, 'status' | 'refunds'> & Partial<Pick<Order, 'statusReason' | 'payment'>>,
): string {
  const reason =
    order.statusReason && order.statusReason !== 'CUSTOMER_CANCELLED'
      ? REJECT_REASON_WORDS[order.statusReason]
      : undefined;
  // The café cancelled it, and said why.
  if (order.status === 'CANCELLED' && reason)
    return order.refunds.length > 0
      ? `${reason}. The café cancelled this order. You'll get a full refund to the account you paid from.`
      : `${reason}. The café cancelled this order.`;
  if (order.status === 'CANCELLED' && order.refunds.length > 0)
    return 'This order was cancelled. Your payment goes back to the account you paid from.';
  // Settlement pays the café only from a paid payment (post_order_settled); a counter order has none.
  if (
    order.status === 'EXPIRED' &&
    (order.payment?.state === 'PAID' || order.payment?.state === 'PARTIALLY_REFUNDED')
  )
    return "Not collected. The café has been paid; if you're on your way, talk to them.";
  if (order.status === 'REJECTED' && reason)
    return `${reason}. You'll get a full refund to the account you paid from.`;
  return statusMeta(order.status).customerCopy;
}

/** "You'll get ₹195 back" before the tap; a policy that keeps everything says so. */
export function refundLine(refundPaise: number): string {
  if (refundPaise <= 0) return 'Nothing comes back';
  // Whole rupees through the shared formatter; a part-rupee refund shows its paise rather than rounding up.
  const amount =
    refundPaise % 100 === 0 ? formatPrice(refundPaise / 100) : `₹${(refundPaise / 100).toFixed(2)}`;
  return `You'll get ${amount} back`;
}

/**
 * The late banner's offer (P5.9): after the server found the order late, and only while the server still offers a
 * cancel (`order.cancel` is judged on every read), the customer may leave for a full refund.
 */
export function offersLateCancel(
  order: Pick<Order, 'status' | 'slaBreachedAt'> & { cancel?: unknown },
): boolean {
  return isLate(order) && Boolean(order.cancel);
}

/** "Collect by 1:45 PM" while a READY order waits; the time is in the device's zone. Null for any other order. */
export function collectByLine(order: Pick<Order, 'status' | 'pickupDeadline'>): string | null {
  return order.status === 'READY' && order.pickupDeadline
    ? `Collect by ${formatTime(order.pickupDeadline)}`
    : null;
}

/** The checkout's promise of how long a ready order waits. */
export function pickupWindowLine(minutes: number): string {
  return `Collect within ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} of it being ready`;
}
