import { z } from 'zod';
import { isAllowedPushEndpoint } from '../domain/notifications';

/** GET /api/me/notifications: `cursor` is the previous page's `nextCursor`, `<created_at>|<id>`. */
export const listNotificationsSchema = z.object({
  cursor: z
    .string()
    .regex(
      /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      'cursor must be a nextCursor from the previous page.',
    )
    .optional(),
});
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
