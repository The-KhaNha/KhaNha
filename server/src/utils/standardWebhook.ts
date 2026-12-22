import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Standard Webhooks signatures (https://www.standardwebhooks.com), as Supabase Auth's HTTP hooks send them (P15 part
 * 07). The secret is `v1,whsec_<base64 key>`; each call carries `webhook-id`, `webhook-timestamp` (Unix seconds) and
 * `webhook-signature`, a space-separated list of `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<raw body>">`.
 */

/** How far a call's timestamp may be from this server's clock: a replay older than this is refused. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export interface WebhookHeaders {
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
}

const keyOf = (secret: string) => Buffer.from(secret.replace(/^v1,whsec_/, ''), 'base64');

const sign = (secret: string, id: string, timestamp: string, rawBody: Buffer) =>
  createHmac('sha256', keyOf(secret)).update(`${id}.${timestamp}.`).update(rawBody).digest();

/** True when one of the call's signatures is the secret's over this body, and its timestamp is recent. */
export function verifyStandardWebhook(
  rawBody: Buffer,
  headers: WebhookHeaders,
  secret: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = sign(secret, id, timestamp, rawBody);
  return signature.split(' ').some((entry) => {
    if (!entry.startsWith('v1,')) return false;
    const given = Buffer.from(entry.slice(3), 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** The headers Supabase Auth would send: for tests and the local stack's checks. */
export function signStandardWebhook(
  rawBody: Buffer,
  secret: string,
  id: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Record<string, string> {
  const timestamp = String(nowSeconds);
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${sign(secret, id, timestamp, rawBody).toString('base64')}`,
  };
}
