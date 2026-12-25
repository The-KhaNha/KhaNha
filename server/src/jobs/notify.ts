import {
  notifyComplaintEvent,
  notifyRunEvent,
  notifyOrderEvent,
  schedulePickupReminder,
  scheduleReviewPrompt,
} from '../services/notification.service';
import { RUN_CLOSED_EVENT } from '../domain/notifications';
import { sendPush } from '../services/push.service';
import type { DomainEvent, JobHandler } from './runner';

type PushSend = { notificationId: string; subscriptionId: string };

/**
 * `q_notifications` (docs/JOBS.md "Notifications"): order events (`order.*`, the `pickup.reminder` queued on
 * `order.ready` and the `review.prompt` queued on `order.collected`) and complaint events (`complaint.*`) become notifications, and each
 * `push.send` that create_notification queues becomes one Web Push to one device. Both are idempotent: a repeated
 * event writes nothing (the row's unique key), and a repeated push carries the same Topic, so it replaces the first.
 */
export const notifyHandler: JobHandler<unknown> = {
  queue: 'q_notifications',
  concurrency: 4,
  visibilityTimeoutSec: 30,
  maxAttempts: 5,
  backoff: { baseSec: 5, maxSec: 900 },
  async handle({ event }, { log }) {
    if (event.type === 'push.send') {
      const { payload, occurredAt } = event as DomainEvent<PushSend>;
      await sendPush(payload, occurredAt, log);
      return;
    }
    if (event.type === RUN_CLOSED_EVENT) {
      log.info({ windowRunId: event.aggregateId }, 'Pre-order run closed');
      await notifyRunEvent(event);
      return;
    }
    if (event.type.startsWith('complaint.')) {
      log.info({ complaintId: event.aggregateId }, 'Complaint event');
      await notifyComplaintEvent(event);
      return;
    }
    log.info({ orderId: event.aggregateId }, 'Order event');
    await notifyOrderEvent(event, log);
    // After the notification: a retry writes no second row, and queues a reminder with the same event id (one row).
    if (event.type === 'order.ready') await schedulePickupReminder(event, log);
    if (event.type === 'order.collected') await scheduleReviewPrompt(event, log);
  },
};
