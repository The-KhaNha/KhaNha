import { z } from 'zod';
import { isAllowedPushEndpoint } from '../domain/notifications';

/** GET /api/me/notifications: `cursor` is the previous page's `nextCursor`, `<created_at>|<id>`. */
export const listNotificationsSchema = z.object({
  cursor: z
    .string()
    .regex(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      'cursor must be a nextCursor from the previous page.',
    )
    .refine(
      (cursor) => isRealTimestamp(cursor.split('|')[0] ?? ''),
      'cursor must be a nextCursor from the previous page.',
    )
    .optional(),
});
/** A calendar date and a time of day that exist (no 30 February, no 25:00): Postgres refuses the rest with a 500. */
function isRealTimestamp(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second = 0] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return (
    year! > 0 &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day &&
    hour! < 24 &&
    minute! < 60 &&
    second < 60
  );
}

export type ListNotificationsQuery = z.infer<typeof listNotificationsSchema>;

/**
 * POST /api/me/push-subscriptions: the browser's PushSubscription.toJSON(). Only an endpoint on a browser's own push
 * service is accepted (domain/notifications.ts): the server will call that URL.
 */
export const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .max(1024, 'endpoint is too long.')
    .refine(isAllowedPushEndpoint, 'endpoint must be an https URL of a browser push service.'),
  keys: z.object({
    // Base64url of exactly what RFC 8291 needs: a 65-byte P-256 public key and a 16-byte secret. Anything else fails in
    // the sender on every push, so it is refused here.
    p256dh: z
      .string()
      .regex(/^[A-Za-z0-9_-]{87}=?$/, 'keys.p256dh must be a base64url P-256 public key.'),
    auth: z
      .string()
      .regex(/^[A-Za-z0-9_-]{22}(==)?$/, 'keys.auth must be a base64url 16-byte secret.'),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushSubscriptionParamsSchema = z.object({
  id: z.uuid('id must be a UUID.').transform((id) => id.toLowerCase()),
});
