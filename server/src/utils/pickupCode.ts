import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './env';

/** What a QR on the pickup card holds: a version, the order and its code. */
const QR_PREFIX = 'fp1';

/** A scanned pickup QR: the prefix, the order id and its six digits. The request schema and the parser share it. */
export const QR_PAYLOAD_PATTERN = new RegExp(
  `^${QR_PREFIX}:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\\d{6})$`,
  'i',
);

/**
 * The order's 6-digit pickup code (P6.2): derived from PICKUP_CODE_SECRET and the order id, never stored, so the
 * database never holds it and only the API can check it. null while codes are off (no secret).
 */
export function pickupCode(orderId: string, secret = env.PICKUP_CODE_SECRET): string | null {
  if (!secret) return null;
  const digest = createHmac('sha256', secret).update(orderId).digest();
  // 2^32 over 10^6 leaves a bias of under one in 4000 per value: nothing a guesser can use.
  return String(digest.readUInt32BE(0) % 10 ** 6).padStart(6, '0');
}

/** Whether this environment has pickup codes at all (PICKUP_CODE_SECRET set). */
export const pickupCodesOn = (): boolean => Boolean(env.PICKUP_CODE_SECRET);

/** The pickup card's QR text. */
export const qrPayload = (orderId: string, code: string): string =>
  `${QR_PREFIX}:${orderId}:${code}`;

/** A scanned QR's order and code, or null when it is not one of ours. */
export function parseQrPayload(text: string): { orderId: string; code: string } | null {
  const match = QR_PAYLOAD_PATTERN.exec(text.trim());
  const [, orderId, code] = match ?? [];
  return orderId && code ? { orderId: orderId.toLowerCase(), code } : null;
}

/** Whether `typed` is the order's code, in constant time. False while codes are off. */
export function codeMatches(orderId: string, typed: string): boolean {
  const expected = pickupCode(orderId);
  if (expected === null || typed.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(typed));
}
