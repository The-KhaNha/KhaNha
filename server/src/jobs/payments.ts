import {
  REFUND_MAX_ATTEMPTS,
  handlePaymentEvent,
  processRefund,
} from '../services/payment.service';
import type { JobHandler } from './runner';

/**
 * `q_payments` (docs/JOBS.md "Payments"): a webhook the inbox kept (`payment.webhook_received`, aggregate: the
 * payment event) and a refund to carry out (`refund.requested`, aggregate: the refund). Both are idempotent: an event
 * is handled once (its processed_at), and a refund is looked up at the provider by our id before it is created.
 * The backoff runs from 5 minutes to 6 hours over REFUND_MAX_ATTEMPTS, about a day in all; the last attempt of a
 * refund leaves it MANUAL_REVIEW instead of dead-lettering it.
 */
export const paymentsHandler: JobHandler<unknown> = {
  queue: 'q_payments',
  concurrency: 2,
  // A provider call is bounded by the adapter's own timeout, well under this.
  visibilityTimeoutSec: 60,
  maxAttempts: REFUND_MAX_ATTEMPTS,
  backoff: { baseSec: 300, maxSec: 21_600 },
  async handle({ event, attempt }, { log }) {
    if (event.type === 'refund.requested') {
      await processRefund(event.aggregateId, attempt, log);
      return;
    }
    if (event.type === 'payment.webhook_received') {
      await handlePaymentEvent(event.aggregateId, log);
      return;
    }
    log.warn({ eventType: event.type }, 'Payments event not handled');
  },
};
