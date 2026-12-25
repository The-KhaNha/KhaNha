import type { Logger } from 'pino';
import { z } from 'zod';
import { gatewayFor } from '../integrations/payments';
import {
  confirmPaidOrder,
  gatewayOf,
  markRefundProcessed,
  type PaymentContext,
} from '../services/payment.service';
import type { Json } from '../types/database';
import { env } from '../utils/env';
import { InvariantError } from '../utils/errors';
import { supabaseAdmin } from '../utils/supabase';
import { SLOW_POLL_SECONDS, type JobHandler } from './runner';

/** Every heal the reconciler makes is recorded as its own (plans/P5_PAYMENTS.md "PR 20"). */
export const RECONCILER_CONTEXT: PaymentContext = {
  actor: { type: 'RECONCILER' },
  requestId: null,
};

// The sweeps' thresholds (docs/PAYMENTS.md "Reconciliation"). Platform constants: they tune how soon a lost signal is
// noticed, never what happens to the money.
/** Rows read per page; a sweep pages through every eligible row (eachPage). */
export const SWEEP_BATCH = 100;
/** How far back a payment whose hold ended is still asked about: a provider settles a late payment within hours. */
export const PAYMENT_LOOKBACK_HOURS = 24;
/** A REQUESTED refund this old with no job queued is queued again. */
export const REFUND_REQUEUE_AFTER_MINUTES = 15;
/** A PROCESSING refund this old is looked up at its provider. */
export const REFUND_LOOKUP_AFTER_MINUTES = 60;
/** A COLLECTED or EXPIRED order unsettled this long after its move is settled. */
export const SETTLE_AFTER_MINUTES = 15;
/** GST on a gateway's fee: 18%, in basis points. */
export const GATEWAY_FEE_GST_BPS = 1800;
/** How far either side of the day the report is read, so a payment confirmed just across midnight still matches. */
export const SETTLEMENT_LAG_HOURS = 6;
/** Providers in India report by the day in India. */
const SETTLEMENT_DAY_OFFSET = '+05:30';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface SweepResult {
  paymentsConfirmed: number;
  paymentsFailed: number;
  refundsProcessed: number;
  refundsRequeued: number;
  unrefundedOrders: number;
  ordersSettled: number;
  /** Fees of payments the nightly match found unconfirmed, posted once they were confirmed. */
  lateFeesPosted: number;
}

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();

const NO_ID = '00000000-0000-0000-0000-000000000000';

/** Rows a page reads, and the call that tells the health check the sweep is still moving (JobContext.active). */
interface Paging {
  batch: number;
  active: () => void;
}

/**
 * Every eligible row, a page at a time in id order. Rows that stay eligible (a provider still pending, a lookup that
 * failed) never hide the rows behind them; each query's own window bounds the total.
 */
// ponytail: one sweep visits every eligible row; a persisted cursor if a sweep ever outgrows its visibility timeout.
async function eachPage<T extends { id: string }>(
  { batch, active }: Paging,
  page: (afterId: string) => PromiseLike<{ data: T[] }>,
  visit: (row: T) => Promise<void>,
): Promise<void> {
  let after = NO_ID;
  for (;;) {
    const { data } = await page(after);
    for (const row of data) await visit(row);
    // A sweep that pages through many rows can outlast its visibility timeout: each page is progress.
    active();
    const last = data.at(-1);
    if (!last || data.length < batch) return;
    after = last.id;
  }
}

/**
 * Payments still unpaid after their hold ended, with a provider order: asked again through confirmPaidOrder, which a
 * webhook would have run. PAID confirms it (a late payment is refunded by confirm_payment); FAILED marks it; PENDING
 * leaves it abandoned. A FAILED payment is asked too: the customer may have retried on the same provider order and
 * paid.
 */
async function sweepPayments(
  now: Date,
  paging: Paging,
  log: Logger,
  result: SweepResult,
): Promise<void> {
  const page = (after: string) =>
    supabaseAdmin
      .from('payments')
      .select('id, order_id, state, orders!inner (hold_expires_at)')
      .in('state', ['CREATED', 'PENDING', 'EXPIRED', 'FAILED'])
      .lt('orders.hold_expires_at', now.toISOString())
      .gte('orders.hold_expires_at', ago(now, PAYMENT_LOOKBACK_HOURS * HOUR_MS))
      .gt('id', after)
      .order('id')
      .limit(paging.batch)
      .throwOnError();
  await eachPage(paging, page, async ({ order_id: orderId, state }) => {
    try {
      const status = await confirmPaidOrder(orderId, RECONCILER_CONTEXT);
      if (status === 'PAID') result.paymentsConfirmed += 1;
      // Counted when this sweep marked it, not each time a payment already FAILED is asked again.
      if (status === 'FAILED' && state !== 'FAILED') result.paymentsFailed += 1;
    } catch (err) {
      // One payment the provider will not answer for must not stop the rest; the next sweep asks again.
      if (err instanceof InvariantError)
        log.error({ err, orderId }, 'Reconciler found a payment it cannot confirm');
      else log.warn({ err, orderId }, 'Reconciler could not check a payment');
    }
  });
}

/**
 * Refunds stuck on the way out. PROCESSING for an hour: looked up at the provider, marked processed if it paid
 * (mark_refund_processed, as the webhook would), queued again otherwise. REQUESTED for 15 minutes: queued again
 * (requeue_refund), unless its job is still in q_payments.
 */
async function sweepRefunds(
  now: Date,
  paging: Paging,
  log: Logger,
  result: SweepResult,
): Promise<void> {
  const processing = (after: string) =>
    supabaseAdmin
      .from('refunds')
      .select('id, payment:payments!inner (provider, gateway_order_id)')
      .eq('state', 'PROCESSING')
      .lt('updated_at', ago(now, REFUND_LOOKUP_AFTER_MINUTES * MINUTE_MS))
      .gt('id', after)
      .order('id')
      .limit(paging.batch)
      .throwOnError();
  await eachPage(paging, processing, async (refund) => {
    try {
      const found = await gatewayOf(refund.payment.provider).getRefund(
        refund.payment.gateway_order_id,
        refund.id,
      );
      if (found?.status === 'PROCESSED') {
        if (await markRefundProcessed(refund.id, found.gatewayRefundId, RECONCILER_CONTEXT))
          result.refundsProcessed += 1;
      } else if (await requeue(refund.id)) result.refundsRequeued += 1;
    } catch (err) {
      log.warn({ err, refundId: refund.id }, 'Reconciler could not look up a refund');
    }
  });

  // A REQUESTED refund whose job is still queued stays eligible: paging keeps it from hiding the rest.
  const requested = (after: string) =>
    supabaseAdmin
      .from('refunds')
      .select('id')
      .eq('state', 'REQUESTED')
      .lt('updated_at', ago(now, REFUND_REQUEUE_AFTER_MINUTES * MINUTE_MS))
      .gt('id', after)
      .order('id')
      .limit(paging.batch)
      .throwOnError();
  await eachPage(paging, requested, async ({ id }) => {
    if (await requeue(id)) result.refundsRequeued += 1;
  });
}

async function requeue(refundId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .rpc('requeue_refund', { p_refund_id: refundId, p_actor: RECONCILER_CONTEXT.actor })
    .throwOnError();
  return data;
}

/** A paid order rejected or cancelled with no refund is a bug: recorded once, an error line each, never healed. */
async function sweepUnrefunded(log: Logger, result: SweepResult): Promise<void> {
  const { data } = await supabaseAdmin
    .rpc('record_unrefunded_orders', { p_limit: SWEEP_BATCH })
    .throwOnError();
  for (const row of data) {
    log.error(
      { exceptionId: row.exception_id, orderId: row.order_id, orderNumber: row.order_number },
      'Paid order closed without a refund',
    );
  }
  result.unrefundedOrders = data.length;
}

/** One recon.sweep: each sweep heals through the function a webhook or a job would have used, and only once. */
export async function runSweeps(
  log: Logger,
  now = new Date(),
  batch = SWEEP_BATCH,
  active: () => void = () => {},
): Promise<SweepResult> {
  const paging: Paging = { batch, active };
  const result: SweepResult = {
    paymentsConfirmed: 0,
    paymentsFailed: 0,
    refundsProcessed: 0,
    refundsRequeued: 0,
    unrefundedOrders: 0,
    ordersSettled: 0,
    lateFeesPosted: 0,
  };
  await sweepPayments(now, paging, log, result);
  await sweepRefunds(now, paging, log, result);
  await sweepUnrefunded(log, result);
  const { data: settled } = await supabaseAdmin
    .rpc('settle_unsettled_orders', {
      p_now: now.toISOString(),
      p_after: `${SETTLE_AFTER_MINUTES} minutes`,
      p_limit: SWEEP_BATCH,
      p_actor: RECONCILER_CONTEXT.actor,
    })
    .throwOnError();
  result.ordersSettled = settled;
  // After the payments sweep, so a payment it confirmed just now has its fee posted in the same sweep.
  const { data: lateFees } = await supabaseAdmin
    .rpc('post_late_gateway_fees', {
      p_gst_bps: GATEWAY_FEE_GST_BPS,
      p_limit: SWEEP_BATCH,
      p_actor: RECONCILER_CONTEXT.actor,
    })
    .throwOnError();
  result.lateFeesPosted = lateFees;
  // A healthy database leaves every count at 0: then nothing above debug, every ten minutes.
  if (Object.values(result).some((count) => count > 0)) log.info(result, 'Reconciler healed');
  else log.debug(result, 'Reconciler found nothing to heal');
  return result;
}

export interface RecordedSettlement {
  runId: string;
  matched: number;
  mismatched: number;
  feePaise: number;
  exceptions: { id: string; kind: string; orderId: string | null }[];
}

/**
 * The nightly match of one day (YYYY-MM-DD, the day in India) for the environment's provider: its report against our
 * payments and refunds, the fees posted, ledger_integrity(), each mismatch an exception with an error line
 * (record_settlement, one transaction). null when there is no provider, or the day has run already.
 */
export async function reconcileSettlement(
  day: string,
  log: Logger,
  provider = env.PAYMENT_PROVIDER,
): Promise<RecordedSettlement | null> {
  if (provider === 'none') {
    log.info({ day }, 'No payment provider to reconcile');
    return null;
  }
  // The nightly job asks again for the three days before yesterday (emit_recon_settlement's catch-up): a day already
  // matched for this provider costs one read here, not a report from the provider; another provider's run of it does not
  // count (a staging switch of provider still gets its own match).
  const { data: done } = await supabaseAdmin
    .from('recon_runs')
    .select('id')
    .eq('provider', provider)
    .eq('day', day)
    .maybeSingle()
    .throwOnError();
  if (done) {
    log.info({ day, provider }, 'Settlement day already reconciled');
    return null;
  }
  const from = new Date(`${day}T00:00:00${SETTLEMENT_DAY_OFFSET}`);
  const to = new Date(from.getTime() + DAY_MS);
  const lag = SETTLEMENT_LAG_HOURS * HOUR_MS;
  const report = await gatewayFor(provider).listSettlements({
    from: new Date(from.getTime() - lag),
    to: new Date(to.getTime() + lag),
  });
  const { data } = await supabaseAdmin
    .rpc('record_settlement', {
      p_provider: provider,
      p_day: day,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
      p_report: report as unknown as Json,
      p_gst_bps: GATEWAY_FEE_GST_BPS,
      p_actor: RECONCILER_CONTEXT.actor,
    })
    .throwOnError();
  if (data === null) {
    log.info({ day, provider }, 'Settlement day already reconciled');
    return null;
  }
  const recorded = data as unknown as RecordedSettlement;
  // P8.7 alarms on these: one per problem, with what an operator needs to find it.
  for (const exception of recorded.exceptions)
    log.error(
      {
        exceptionId: exception.id,
        kind: exception.kind,
        orderId: exception.orderId,
        day,
        provider,
      },
      'Reconciliation exception',
    );
  log.info(
    {
      day,
      provider,
      matched: recorded.matched,
      mismatched: recorded.mismatched,
      feePaise: recorded.feePaise,
    },
    'Settlement reconciled',
  );
  return recorded;
}

const settlementPayload = z.object({ day: z.iso.date() });

/** The events reconcileHandler handles: the reconciler's heartbeat capabilities, which its cron jobs wait for. */
export const RECONCILER_EVENTS = ['recon.sweep', 'recon.settlement'] as const;

/**
 * `q_reconciliation` (docs/JOBS.md "The reconciler"): `recon.sweep` every ten minutes, `recon.settlement` nightly.
 * One at a time: pgmq shows a message to one reader, so two reconcilers never run the same one together, and every
 * heal is idempotent in SQL besides. A failed sweep is not worth retrying for long: the next comes in ten minutes.
 */
export const reconcileHandler: JobHandler<unknown> = {
  queue: 'q_reconciliation',
  concurrency: 1,
  // Nobody waits on it: a minute's delay costs nothing.
  pollSeconds: SLOW_POLL_SECONDS,
  // A sweep makes up to SWEEP_BATCH provider calls, each bounded by the adapter's timeout.
  visibilityTimeoutSec: 600,
  maxAttempts: 3,
  backoff: { baseSec: 60, maxSec: 600 },
  async handle({ event }, { log, active }) {
    if (event.type === 'recon.sweep') {
      await runSweeps(log, new Date(), SWEEP_BATCH, active);
      return;
    }
    if (event.type === 'recon.settlement') {
      await reconcileSettlement(settlementPayload.parse(event.payload).day, log);
      return;
    }
    log.warn({ eventType: event.type }, 'Reconciliation event not handled');
  },
};
