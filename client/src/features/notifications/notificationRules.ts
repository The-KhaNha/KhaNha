import type { OrderStatus } from '../../types/api';

// Per-device memory of the notification ask, and the rules for when the ask shows. Storage may be blocked or full
// (private mode): every access is guarded, and a device that cannot remember simply asks again.
const DISMISSED_KEY = 'khanha_push_dismissed';
const SUBSCRIPTION_KEY = 'khanha_push_subscription';
/** The push worker (public/sw.js): registered by usePush().subscribe(), looked up everywhere else. */
export const PUSH_WORKER_URL = '/sw.js';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Nothing to do: the choice is only a convenience.
  }
}

export const isDismissed = (): boolean => read(DISMISSED_KEY) === '1';
export const rememberDismissed = (): void => write(DISMISSED_KEY, '1');
/** The id POST /me/push-subscriptions answered, kept to DELETE it when push is turned off on this device. */
export const savedSubscriptionId = (): string | null => read(SUBSCRIPTION_KEY);
export const saveSubscriptionId = (id: string | null): void => write(SUBSCRIPTION_KEY, id);

/** The VAPID public key (base64url) as the bytes `pushManager.subscribe` wants. */
export function urlBase64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

/** True when this browser can take a push at all (no registration happens here). */
export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * iOS Safari outside the home screen has no PushManager; `navigator.standalone` exists only there, and is false until
 * the app is added to the home screen.
 */
export function needsHomeScreen(): boolean {
  return (
    !('PushManager' in window) &&
    (navigator as Navigator & { standalone?: boolean }).standalone === false
  );
}

export interface AskState {
  /** config.push is set and the notifications_push flag is on. */
  enabled: boolean;
  supported: boolean;
  homeScreenFirst: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  dismissed: boolean;
}

/** Whether the ask card shows: every condition in the P6 PR 10 brief, in one place. */
export function shouldAsk(s: AskState): boolean {
  if (!s.enabled || s.dismissed) return false;
  if (s.homeScreenFirst) return true;
  return s.supported && s.permission !== 'denied' && !s.subscribed;
}

/** The order page offers the ask while the wait is still ahead (the server's `order.confirmed` statuses). */
export const asksForPushOnOrder = (status: OrderStatus): boolean =>
  status === 'PLACED' || status === 'PREPARING';

/**
 * Signing out ends this device's push: the browser's subscription is dropped at the push service, so the next push
 * for the old account gets a 410 and the server revokes it. Without this a shared phone keeps showing the previous
 * person's orders. Needs no token (the session is already gone), and never throws: sign-out must not fail on it.
 */
export async function forgetDevicePush(): Promise<void> {
  saveSubscriptionId(null);
  try {
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration(PUSH_WORKER_URL);
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
  } catch {
    // A browser that refuses leaves an endpoint the server revokes on its first failed send.
  }
}
