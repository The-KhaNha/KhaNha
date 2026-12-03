/** One device's subscription, as the browser gave it. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What the device shows. Never a phone number or a pickup code: a push passes through the browser's push service. */
export interface PushMessage {
  /** The notification's id: the shown notification's `tag` and the push's Topic, so a repeat replaces the first. */
  id: string;
  title: string;
  body: string;
  path: string;
}

/**
 * Sends one push (docs/JOBS.md "Web Push"). Resolves `sent`, or `gone` when the push service no longer knows the
 * subscription (404 or 410: revoke it). Throws an IntegrationError otherwise, retryable when a later try may succeed
 * (a timeout, a 429 or a 5xx).
 */
export interface PushSender {
  /** `ttlSeconds`: how long the push service may hold it, what is left of the notification's fresh window. */
  send(target: PushTarget, message: PushMessage, ttlSeconds: number): Promise<'sent' | 'gone'>;
}
