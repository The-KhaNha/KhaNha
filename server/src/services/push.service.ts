import type { Logger } from 'pino';
import {
  freshSecondsLeft,
  MAX_PUSH_DEVICES,
  quietReason,
  templateById,
} from '../domain/notifications';
import { pushSender } from '../integrations/push';
import type { PushSubscriptionInput } from '../schemas/notification.schema';
import type { PushSubscriptionDto } from '../types/api';
import { notFound } from '../utils/errors';
import { supabaseAdmin } from '../utils/supabase';
import { mayStillReview, orderStatus, pushOn } from './notification.service';

/**
 * Saves this device's subscription for the caller. Keyed by the endpoint: a device that was someone else's is re-bound
 * to the caller (one browser, one person signed in), and a revoked one comes back to life.
 */
export async function savePushSubscription(
  userId: string,
  input: PushSubscriptionInput,
  userAgent: string | undefined,
): Promise<PushSubscriptionDto> {
  const { data } = await supabaseAdmin
    .from('push_subscriptions')
    .upsert(
      {
        user_id: userId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        user_agent: userAgent?.slice(0, 300) ?? null,
        last_seen_at: new Date().toISOString(),
        revoked_at: null,
      },
      { onConflict: 'endpoint' },
    )
    .select('id')
    .single()
    .throwOnError();
  // Each device is one queued push per notification: a cap keeps one account from flooding the shared queue. The
  // devices past it are deleted, not revoked: a revoked row stays for good, so made-up endpoints would grow the table
  // without end (security scan 27 December 2026, F8). A device that comes back subscribes again.
  const { data: extra } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id')
    .eq('user_id', userId)
    .is('revoked_at', null)
    .order('last_seen_at', { ascending: false })
    .range(MAX_PUSH_DEVICES, MAX_PUSH_DEVICES + 999)
    .throwOnError();
  if (extra.length > 0) {
    await supabaseAdmin
      .from('push_subscriptions')
      .delete()
      // A device re-bound to another account between the read and this write is that account's now: left alone.
      .eq('user_id', userId)
      .in(
        'id',
        extra.map((row) => row.id),
      )
      .throwOnError();
  }
  return { id: data.id };
}

/** Removes one of the caller's subscriptions (push turned off on this device). Someone else's is 404. */
export async function deletePushSubscription(userId: string, id: string): Promise<void> {
  const { data } = await supabaseAdmin
    .from('push_subscriptions')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select('id')
    .throwOnError();
  if (data.length === 0) throw notFound('There is no such push subscription.');
}

type PushResult = 'sent' | 'gone' | 'skipped';

/**
 * Sends one notification to one subscription (a `push.send` message from create_notification). Everything is checked
 * again on every try: the notification still exists, push is still on, it is not stale or overtaken, a rating prompt's
 * order may still be reviewed, and (read last,
 * just before the send) the subscription is live and still the notification's user's. Any of those failing sends
 * nothing and the message is done. The push service holds it only for what is left of the fresh window. A gone
 * endpoint is revoked; a retryable failure throws for the runner. `clock` is read at each check, not once at entry.
 */
export async function sendPush(
  { notificationId, subscriptionId }: { notificationId: string; subscriptionId: string },
  occurredAt: string,
  log: Logger,
  clock: () => number = Date.now,
): Promise<PushResult> {
  const sender = pushSender();
  if (!sender) return skipped(log, notificationId, 'off');
  const { data: notification } = await supabaseAdmin
    .from('notifications')
    .select('id, user_id, store_id, type, title, body, data')
    .eq('id', notificationId)
    .maybeSingle()
    .throwOnError();
  if (!notification) return skipped(log, notificationId, 'purged');
  if (!(await pushOn(notification.store_id, notification.user_id)))
    return skipped(log, notificationId, 'off');

  const { path, orderId } = notification.data as { path?: string; orderId?: string };
  const template = templateById(notification.type);
  const status = orderId ? await orderStatus(orderId) : null;
  if (!template || !status || !path) return skipped(log, notificationId, 'orphaned');
  const quiet = quietReason(template, { occurredAt, status, now: clock() });
  if (quiet) return skipped(log, notificationId, quiet);
  // Rated, or reviews turned off, since the row was written.
  if (
    template.onlyUnreviewed &&
    !(await mayStillReview({
      // Both set: the status was read by this order id, and an order's notification has its store.
      id: orderId as string,
      store_id: notification.store_id as string,
      user_id: notification.user_id,
    }))
  )
    return skipped(log, notificationId, 'reviewed');

  // Last, so a device re-bound to another account while the checks above ran is seen.
  const { data: subscription } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth, revoked_at')
    .eq('id', subscriptionId)
    .maybeSingle()
    .throwOnError();
  if (!subscription || subscription.revoked_at || subscription.user_id !== notification.user_id)
    return skipped(log, notificationId, 'unsubscribed');
  const ttlSeconds = freshSecondsLeft(occurredAt, clock());
  if (ttlSeconds <= 0) return skipped(log, notificationId, 'stale');

  const result = await sender.send(
    subscription,
    { id: notification.id, title: notification.title, body: notification.body, path },
    ttlSeconds,
  );
  if (result === 'gone') {
    await supabaseAdmin
      .from('push_subscriptions')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', subscription.id)
      .throwOnError();
  }
  // One line per send: P8.7 counts them.
  log.info({ notificationId, subscriptionId, result }, 'Push sent');
  return result;
}

function skipped(log: Logger, notificationId: string, reason: string): PushResult {
  log.debug({ notificationId, reason }, 'Push skipped');
  return 'skipped';
}
