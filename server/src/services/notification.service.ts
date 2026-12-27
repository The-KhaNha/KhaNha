import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import {
  complaintNotices,
  freshSecondsLeft,
  runClosedNotice,
  PICKUP_REMINDER_MINUTES,
  quietReason,
  REVIEW_PROMPT_MINUTES,
  templatesFor,
  type OrderFacts,
  type OrderTemplate,
} from '../domain/notifications';
import { pushSender } from '../integrations/push';
import { whatsAppSender } from '../integrations/whatsapp';
import type { NotificationsPageDto } from '../types/api';
import type { OrderStatus } from '../types/enums';
import { toNotificationDto } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';
import { complaintFacts } from './complaint.service';
import { isEnabled } from './flags.service';
import { orderHasReview } from './review.service';
import { storePeopleIds } from './team.service';

/** The inbox's page. */
const NOTIFICATIONS_PAGE_SIZE = 20;

/** The parts of an outbox event (jobs/runner.ts `DomainEvent`) a notification needs. */
interface OrderEvent {
  eventId: string;
  type: string;
  aggregateId: string;
  payload?: unknown;
  actor: { type: string; id?: string } | null;
  requestId: string | null;
  occurredAt: string;
}

/** Whether a store's order notifications are pushed to this user: the keys are set and the flag is on for them. */
export async function pushOn(storeId: string | null, userId: string): Promise<boolean> {
  if (!pushSender()) return false;
  return isEnabled('notifications_push', { storeId: storeId ?? undefined, userId });
}

/**
 * Whether order updates may go on WhatsApp to this user: a provider is configured and the flag is on for them. The
 * chat being linked and opted in and the store's number being LIVE are create_notification's to check, with the row.
 */
export async function whatsappOn(storeId: string | null, userId: string): Promise<boolean> {
  if (!whatsAppSender()) return false;
  return isEnabled('notifications_whatsapp', { storeId: storeId ?? undefined, userId });
}

/** An order as a template needs it, with who it belongs to and where it stands; null once it is gone. */
export async function orderFacts(orderId: string) {
  const { data: order } = await supabaseAdmin
    .from('orders')
    .select(
      'id, user_id, store_id, status, order_number, pickup_token, store_name, estimated_ready_at, window_run_id, store:stores (slug, timezone)',
    )
    .eq('id', orderId)
    .maybeSingle()
    .throwOnError();
  if (!order) return null;
  const facts: OrderFacts = {
    id: order.id,
    orderNumber: order.order_number,
    pickupToken: order.pickup_token,
    storeName: order.store_name,
    storeSlug: order.store?.slug ?? null,
    estimatedReadyAt: order.estimated_ready_at,
    // The join is never empty (orders.store_id is a foreign key); the type cannot say so.
    timezone: order.store?.timezone ?? 'Asia/Kolkata',
    preorder: order.window_run_id !== null,
  };
  return { order, facts };
}

/**
 * Turns one order event into its notifications (docs/JOBS.md "Notifications"): each template the event raises, unless
 * it is stale or the order has moved on, becomes one row per recipient through create_notification, which also queues
 * the pushes. Idempotent: a repeat of the event writes nothing. Returns how many rows were written.
 */
export async function notifyOrderEvent(
  event: OrderEvent,
  log: Logger,
  now = Date.now(),
): Promise<number> {
  const templates = templatesFor(event.type);
  if (templates.length === 0) return 0;
  const refund = event.type.startsWith('refund.') ? await refundOf(event.aggregateId) : null;
  const found = await orderFacts(refund ? refund.order_id : event.aggregateId);
  if (!found) return 0;
  const { order } = found;
  const facts: OrderFacts = {
    ...found.facts,
    ...(refund && { refundPaise: refund.amount_paise }),
  };

  let written = 0;
  for (const template of templates) {
    const quiet = quietReason(template, {
      occurredAt: event.occurredAt,
      status: order.status,
      now,
    });
    if (quiet) {
      log.debug({ orderId: order.id, template: template.id, quiet }, 'Notification skipped');
      continue;
    }
    if (template.notForPreorder && facts.preorder) continue;
    if (template.onlyUnreviewed && !(await mayStillReview(order))) {
      log.debug({ orderId: order.id, template: template.id }, 'Notification skipped');
      continue;
    }
    const recipients =
      template.audience === 'customer' ? [order.user_id] : await storePeopleIds(order.store_id);
    for (const userId of recipients) {
      if (template.notByRecipient && event.actor?.id === userId) continue;
      if (await writeNotification(template, facts, order.store_id, userId, event)) written += 1;
    }
  }
  return written;
}

/**
 * The pickup reminder (P5.9): on order.ready, a `pickup.reminder` for this order is queued to arrive
 * PICKUP_REMINDER_MINUTES before its pickup deadline, and notifyOrderEvent sends it then only if the order is still
 * READY. Its event id comes from order.ready's, so a repeat of that event (or of this job) makes one reminder row.
 * Returns whether one was queued: none for an order that moved on, has no deadline, or whose window leaves less
 * than a minute before the reminder.
 */
export async function schedulePickupReminder(
  event: OrderEvent,
  log: Logger,
  now = Date.now(),
): Promise<boolean> {
  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('id, store_id, status, pickup_deadline')
    .eq('id', event.aggregateId)
    .maybeSingle()
    .throwOnError();
  if (!order || order.status !== 'READY' || !order.pickup_deadline) return false;
  const remindAt = Date.parse(order.pickup_deadline) - PICKUP_REMINDER_MINUTES * 60 * 1000;
  const delaySeconds = Math.floor((remindAt - now) / 1000);
  if (delaySeconds < 60) return false;
  await supabaseAdmin
    .rpc('queue_send_delayed', {
      p_queue: 'q_notifications',
      p_message: {
        eventId: derivedEventId('pickup.reminder', event.eventId),
        type: 'pickup.reminder',
        aggregateId: order.id,
        storeId: order.store_id,
        payload: {},
        actor: null,
        requestId: event.requestId,
        // When it is news: the stale check counts from here, not from order.ready.
        occurredAt: new Date(remindAt).toISOString(),
      },
      p_delay_seconds: delaySeconds,
    })
    .throwOnError();
  log.debug({ orderId: order.id, delaySeconds }, 'Pickup reminder queued');
  return true;
}

/**
 * The rating prompt (P7.5): on order.collected, a `review.prompt` for this order is queued to arrive
 * REVIEW_PROMPT_MINUTES after the collection itself, and notifyOrderEvent sends it then only if the order is still
 * unreviewed and reviews are on for its customer. Its event id comes from order.collected's, so a repeat makes one
 * prompt row. Returns whether one was queued: none for an order that is not COLLECTED, or whose prompt is already stale.
 */
export async function scheduleReviewPrompt(
  event: OrderEvent,
  log: Logger,
  now = Date.now(),
): Promise<boolean> {
  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('id, store_id, status')
    .eq('id', event.aggregateId)
    .maybeSingle()
    .throwOnError();
  if (!order || order.status !== 'COLLECTED') return false;
  const dueAt = new Date(
    Date.parse(event.occurredAt) + REVIEW_PROMPT_MINUTES * 60 * 1000,
  ).toISOString();
  // An event processed this late says nothing. This also covers a closed review window: it is at least a day long.
  if (freshSecondsLeft(dueAt, now) <= 0) return false;
  const delaySeconds = Math.max(0, Math.floor((Date.parse(dueAt) - now) / 1000));
  await supabaseAdmin
    .rpc('queue_send_delayed', {
      p_queue: 'q_notifications',
      p_message: {
        eventId: derivedEventId('review.prompt', event.eventId),
        type: 'review.prompt',
        aggregateId: order.id,
        storeId: order.store_id,
        payload: {},
        actor: null,
        requestId: event.requestId,
        // When it is news: the stale check counts from here, not from order.collected.
        occurredAt: dueAt,
      },
      p_delay_seconds: delaySeconds,
    })
    .throwOnError();
  log.debug({ orderId: order.id, delaySeconds }, 'Review prompt queued');
  return true;
}

/** Whether the order's customer may still be asked to rate it: no review of it yet, and `reviews` on for them. */
export async function mayStillReview(order: { id: string; store_id: string; user_id: string }) {
  if (await orderHasReview(order.id)) return false;
  // The role too: a flag limited to roles is off for a caller without one.
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('id', order.user_id)
    // delete_own_account keeps the profile (and its role) with deleted_at set.
    .is('deleted_at', null)
    .maybeSingle()
    .throwOnError();
  // A deleted account gets no prompt.
  if (!profile) return false;
  return isEnabled('reviews', {
    storeId: order.store_id,
    userId: order.user_id,
    role: profile.role,
  });
}

/** A stable uuid for a message derived from an event: the same event always gives the same id. */
function derivedEventId(kind: string, eventId: string): string {
  const hex = createHash('sha256').update(`${kind}:${eventId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function refundOf(refundId: string) {
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('order_id, amount_paise')
    .eq('id', refundId)
    .maybeSingle()
    .throwOnError();
  return data;
}

/**
 * One complaint event's notifications (P7-B.7), in the inbox only. A complaint sent to the grievance officer tells no
 * store: its `store_id` is null.
 */
export async function notifyComplaintEvent(event: OrderEvent): Promise<number> {
  const complaint = await complaintFacts(event.aggregateId);
  if (!complaint) return 0;
  const { order, store, store_id: storeId, status, resolution } = complaint;
  const notices = complaintNotices(event.type, {
    order: order && { id: order.id, label: order.pickup_token ?? `#${order.order_number}` },
    store,
    status,
    openedAs: (event.payload as { status?: string } | undefined)?.status,
    resolution,
  });
  const recipients = {
    customer: () => Promise.resolve([complaint.user_id]),
    managers: () => (storeId ? storePeopleIds(storeId, 'managers') : Promise.resolve([])),
    admins: adminIds,
  };
  let written = 0;
  for (const { id, audience, content } of notices) {
    for (const userId of await recipients[audience]()) {
      const { data } = await supabaseAdmin
        .rpc('create_notification', {
          p_user_id: userId,
          // Null for a complaint to the officer: the column allows it, the generated argument type cannot say so.
          p_store_id: storeId as string,
          p_event_id: event.eventId,
          p_type: id,
          p_title: content.title,
          p_body: content.body,
          p_data: { path: content.path, ...(order && { orderId: order.id }) },
          p_push: false,
          p_occurred_at: event.occurredAt,
          p_request_id: event.requestId ?? undefined,
        })
        .throwOnError();
      if (data) written += 1;
    }
  }
  return written;
}

/**
 * A pre-order's closed run (P7-B.5): one inbox notice to each of its store's people. Inbox only, as a complaint's: the
 * push sender sends order templates, and the board's Pre-orders lane shows the closed run at once.
 */
export async function notifyRunEvent(event: OrderEvent): Promise<number> {
  const { data: run } = await supabaseAdmin
    .from('order_window_runs')
    .select('store_id, pickup_from, skipped, closed_at, store:stores!inner (slug, timezone)')
    .eq('id', event.aggregateId)
    .maybeSingle()
    .throwOnError();
  if (!run) return 0;
  const payload = event.payload as {
    name: string;
    orders: number;
    pickupFrom: string;
    closedAt?: string;
  };
  // Moved or skipped since it closed (P7-B PR 14b): a moved run closes again at its new time with its own notice, and
  // a skipped one has nothing left to make. This one would send the café to cook the old batch. A move of the cutoff
  // alone keeps the pickup but reopens the run (closed_at cleared), so that is checked too.
  if (
    run.skipped ||
    run.closed_at === null ||
    Date.parse(run.pickup_from) !== Date.parse(payload.pickupFrom) ||
    // Closed again since (moved, reopened, closed): this notice's count is the earlier close's. One queued before
    // closedAt was added has only the checks above.
    (payload.closedAt !== undefined && Date.parse(payload.closedAt) !== Date.parse(run.closed_at))
  )
    return 0;
  const content = runClosedNotice(payload, run.store);
  let written = 0;
  for (const userId of await storePeopleIds(run.store_id)) {
    const { data } = await supabaseAdmin
      .rpc('create_notification', {
        p_user_id: userId,
        p_store_id: run.store_id,
        p_event_id: event.eventId,
        p_type: 'preorder.closed',
        p_title: content.title,
        p_body: content.body,
        p_data: { path: content.path, windowRunId: event.aggregateId },
        p_push: false,
        p_occurred_at: event.occurredAt,
        p_request_id: event.requestId ?? undefined,
      })
      .throwOnError();
    if (data) written += 1;
  }
  return written;
}

async function adminIds(): Promise<string[]> {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('role', 'ADMIN')
    .throwOnError();
  return data.map(({ id }) => id);
}

async function writeNotification(
  template: OrderTemplate,
  order: OrderFacts,
  storeId: string,
  userId: string,
  event: OrderEvent,
): Promise<boolean> {
  const { title, body, path } = template.render(order);
  const { data } = await supabaseAdmin
    .rpc('create_notification', {
      p_user_id: userId,
      p_store_id: storeId,
      p_event_id: event.eventId,
      p_type: template.id,
      p_title: title,
      p_body: body,
      p_data: { path, orderId: order.id },
      p_push: template.push && (await pushOn(storeId, userId)),
      p_occurred_at: event.occurredAt,
      p_request_id: event.requestId ?? undefined,
      p_whatsapp: template.whatsapp !== undefined && (await whatsappOn(storeId, userId)),
    })
    .throwOnError();
  return data;
}

/** The caller's own notifications, newest first; `cursor` is the previous page's `nextCursor`. Never cached. */
export async function listNotifications(
  userId: string,
  cursor?: string,
): Promise<NotificationsPageDto> {
  let query = supabaseAdmin
    .from('notifications')
    .select('id, type, title, body, data, created_at, read_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    // The id breaks ties, so two rows at the same instant are both paged, in a fixed order.
    .order('id', { ascending: false })
    .limit(NOTIFICATIONS_PAGE_SIZE + 1);
  if (cursor) {
    const [at, id] = cursor.split('|');
    query = query.or(`created_at.lt."${at}",and(created_at.eq."${at}",id.lt.${id})`);
  }
  const { data } = await query.throwOnError();
  const page = data.slice(0, NOTIFICATIONS_PAGE_SIZE);
  const last = page.at(-1);
  return {
    notifications: page.map(toNotificationDto),
    nextCursor:
      data.length > NOTIFICATIONS_PAGE_SIZE && last ? `${last.created_at}|${last.id}` : null,
  };
}

/** Marks every unread notification of the caller's as read (the inbox was opened). */
export async function markNotificationsRead(userId: string): Promise<void> {
  await supabaseAdmin
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('read_at', null)
    .throwOnError();
}

/** One notification as a channel sends it (the WhatsApp handler); null once purged. */
export async function notificationForSend(id: string) {
  const { data } = await supabaseAdmin
    .from('notifications')
    .select('id, user_id, store_id, type, data')
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  return data;
}

/** An order's status, for the push handler's quiet rule. Null once the order is gone. */
export async function orderStatus(orderId: string): Promise<OrderStatus | null> {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('status')
    .eq('id', orderId)
    .maybeSingle()
    .throwOnError();
  return data?.status ?? null;
}
