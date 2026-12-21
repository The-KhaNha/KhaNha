import { handleInbound, sendWhatsAppNotification } from '../services/whatsapp.service';
import type { DomainEvent, JobHandler } from './runner';

/**
 * `q_whatsapp` (docs/JOBS.md "WhatsApp"): each inbound message the webhook stored (`whatsapp.received`, the event's
 * aggregate is its whatsapp_events row) and each `whatsapp.send` create_notification queued. Both are idempotent: a
 * handled row is skipped, and a notification already sent is not sent again (whatsapp_sends).
 */
export const whatsappHandler: JobHandler<unknown> = {
  queue: 'q_whatsapp',
  concurrency: 4,
  visibilityTimeoutSec: 30,
  maxAttempts: 5,
  backoff: { baseSec: 5, maxSec: 900 },
  async handle({ event, attempt }, { log }) {
    if (event.type === 'whatsapp.send') {
      const { payload, occurredAt } = event as DomainEvent<{ notificationId: string }>;
      await sendWhatsAppNotification(
        payload.notificationId,
        occurredAt,
        log,
        undefined,
        attempt >= whatsappHandler.maxAttempts,
      );
      return;
    }
    await handleInbound(event.aggregateId, event.requestId, log);
  },
};
