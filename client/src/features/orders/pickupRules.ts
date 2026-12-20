import { formatPrice } from '../../lib/format';
import { interpolate, type Translate } from '../../lib/i18n';
import type { Order, Refund } from '../../types/api';
import { statusMeta } from './orderStatus';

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

const REFUND_STATE: Record<Refund['state'], string> = {
  REQUESTED: 'Refund started',
  PROCESSING: 'Refund on its way',
  PROCESSED: 'Refunded',
  MANUAL_REVIEW: 'Refund being checked',
};

/** One refund as the customer reads it (P5.7): where it stands and how much, e.g. "Refunded · ₹120". */
export function describeRefund(refund: Refund): string {
  return `${REFUND_STATE[refund.state]} · ${formatPrice(refund.amountPaise / 100)}`;
}

/**
 * The status copy for this order: a cancelled order that was paid says its money is coming back, never that nothing
 * was charged (the CANCELLED copy is for an order cancelled before payment existed).
 */
export function customerCopyFor(order: Pick<Order, 'status' | 'refunds'>): string {
  if (order.status === 'CANCELLED' && order.refunds.length > 0)
    return 'This order was cancelled. Your payment goes back to the account you paid from.';
  return statusMeta(order.status).customerCopy;
}
