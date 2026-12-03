import { env } from '../../utils/env';
import type { PushSender } from './port';
import { webPushSender } from './webpush';

let override: PushSender | null = null;

/**
 * The sender the VAPID keys configure, read on every call (a test switches them); null when they are not set, and
 * then nothing is pushed while the in-app notifications still work.
 */
export function pushSender(): PushSender | null {
  if (override) return override;
  const {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = env;
  if (!publicKey || !privateKey || !subject) return null;
  return webPushSender({ subject, publicKey, privateKey });
}

/** For tests: send through `fake` instead (fake.ts), or back to the configured sender with null. */
export function usePushSender(fake: PushSender | null): void {
  override = fake;
}
