import { handleInbound, sendWhatsAppNotification } from '../services/whatsapp.service';
import { fetchChatMedia } from '../services/whatsappMedia.service';
import type { DomainEvent, JobHandler } from './runner';

/**
 * `q_whatsapp` (docs/JOBS.md "WhatsApp"): each inbound message the webhook stored (`whatsapp.received`, the event's
 * aggregate is its whatsapp_events row), each `whatsapp.send` create_notification queued, and each customer photo to
 * fetch (`whatsapp.media`, its whatsapp_messages row; P16 PR 06). Both are idempotent: a
 * handled row is skipped, and a notification already sent is not sent again (whatsapp_sends).
 */
export const whatsappHandler: JobHandler<unknown> = {
  queue: 'q_whatsapp',
  concurrency: 4,
  // A photo's download (whatsapp.media) may take Meta's 10-second answer plus a 30-second file: no second reader meanwhile.
  visibilityTimeoutSec: 90,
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
    if (event.type === 'whatsapp.media') {
      await fetchChatMedia(event.aggregateId, {
        requestId: event.requestId,
        lastAttempt: attempt >= whatsappHandler.maxAttempts,
        log,
      });
      return;
    }
    await handleInbound(event.aggregateId, event.requestId, log);
  },
};
