import { sendNotification, WebPushError } from 'web-push';
import { isAllowedPushEndpoint, pushTopic } from '../../domain/notifications';
import { IntegrationError } from '../../utils/errors';
import type { PushSender } from './port';

interface VapidDetails {
  subject: string;
  publicKey: string;
  privateKey: string;
}

/** A push service that has not answered by now is retried (its Topic makes a duplicate replace the first). */
const SEND_TIMEOUT_MS = 10 * 1000;

/**
 * Web Push with VAPID (RFC 8291 encryption, RFC 8292 signing) through the `web-push` library. It sends with one
 * `https.request` and never follows a redirect: a 3xx is a failure like any other non-2xx.
 */
export function webPushSender(vapid: VapidDetails): PushSender {
  return {
    async send(target, message, ttlSeconds) {
      // Checked again here, not only when stored: an endpoint written before the allowlist changed is never called.
      if (!isAllowedPushEndpoint(target.endpoint)) {
        throw new IntegrationError('webpush', 'send', false, {
          cause: new Error('Push endpoint is not on the allowlist'),
        });
      }
      try {
        await sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify(message),
          {
            vapidDetails: vapid,
            // Held by the push service only for what is left of the notification's fresh window.
            TTL: ttlSeconds,
            topic: pushTopic(message.id),
            urgency: 'high',
            timeout: SEND_TIMEOUT_MS,
          },
        );
        return 'sent';
      } catch (err) {
        if (!(err instanceof WebPushError)) {
          // A network error or the timeout: the result is unknown, so try again.
          throw new IntegrationError('webpush', 'send', true, { cause: err });
        }
        // 404/410: this subscription expired or was removed. Not 401/403: those come from our own VAPID keys or subject
        // being wrong, for every device at once; revoking would wipe them all. They dead-letter loudly instead.
        if (err.statusCode === 404 || err.statusCode === 410) return 'gone';
        // A fresh error: WebPushError carries the endpoint, which must not reach a log line.
        throw new IntegrationError(
          'webpush',
          'send',
          err.statusCode === 429 || err.statusCode >= 500,
          {
            cause: new Error(`Push service answered ${err.statusCode}`),
          },
        );
      }
    },
  };
}
