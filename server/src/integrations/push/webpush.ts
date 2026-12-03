import webpush, { WebPushError } from 'web-push';
import {
  isAllowedPushEndpoint,
  NOTIFICATION_STALE_MINUTES,
  pushTopic,
} from '../../domain/notifications';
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
    async send(target, message) {
      // Checked again here, not only when stored: an endpoint written before the allowlist changed is never called.
      if (!isAllowedPushEndpoint(target.endpoint)) {
        throw new IntegrationError('webpush', 'send', false, {
          cause: new Error('Push endpoint is not on the allowlist'),
        });
      }
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify(message),
          {
            vapidDetails: vapid,
            // Held by the push service no longer than the notification is worth showing.
            TTL: NOTIFICATION_STALE_MINUTES * 60,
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
        // 404/410: the subscription expired or was removed. 400/401/403: the push service will never take it (a bad
        // token, or keys rotated since it subscribed): trying again only dead-letters each notification forever.
        if ([400, 401, 403, 404, 410].includes(err.statusCode)) return 'gone';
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
