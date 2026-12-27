import { supabaseAdmin } from '../utils/supabase';
import { SLOW_POLL_SECONDS, type JobHandler } from './runner';

/**
 * `q_analytics` (docs/JOBS.md "Analytics"): an order's, refund's or review's event marks that order's store-day dirty
 * and does nothing else; pg_cron's sweep rebuilds it from the tables (docs/ANALYTICS.md). Idempotent: a day already
 * marked stays marked once.
 */
export const analyticsHandler: JobHandler<{ orderId?: string }> = {
  queue: 'q_analytics',
  concurrency: 4,
  // The sweep runs once a minute: reading sooner gains nothing.
  pollSeconds: SLOW_POLL_SECONDS,
  visibilityTimeoutSec: 60,
  maxAttempts: 30,
  backoff: { baseSec: 60, maxSec: 3600 },
  async handle({ event }, { log }) {
    // An order's events are about the order; a refund's and a review's name theirs in the payload.
    const orderId = event.type.startsWith('order.') ? event.aggregateId : event.payload.orderId;
    if (!orderId) {
      log.warn({ eventType: event.type }, 'Analytics event not handled');
      return;
    }
    await supabaseAdmin.rpc('mark_analytics_order', { p_order_id: orderId }).throwOnError();
  },
};
