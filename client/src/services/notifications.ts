import type { NotificationsPage, PushSubscription as PushSubscriptionRecord } from '../types/api';
import { request } from './api';

export function fetchNotifications(cursor?: string): Promise<NotificationsPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return request<NotificationsPage>(`/me/notifications${query}`);
}

export async function markNotificationsRead(): Promise<void> {
  await request<null>('/me/notifications/read', { method: 'POST' });
}

/** `subscription` is `PushSubscription.toJSON()`: { endpoint, keys: { p256dh, auth } }. */
export async function registerPush(subscription: PushSubscriptionJSON): Promise<string> {
  const { subscription: saved } = await request<{ subscription: PushSubscriptionRecord }>(
    '/me/push-subscriptions',
    { method: 'POST', body: subscription },
  );
  return saved.id;
}

export async function unregisterPush(id: string): Promise<void> {
  await request<null>(`/me/push-subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
