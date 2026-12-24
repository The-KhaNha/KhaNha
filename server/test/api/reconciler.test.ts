// P5 PR 20: the reconciler's sweeps. Each injected case is found and fixed once (a second sweep does nothing), a healthy
// database is left untouched, and two reconcilers sweeping together act once. The clock is injected (runSweeps' `now`)
// instead of back-dating rows. Destructive (local only).
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { reconcileHandler, runSweeps, type SweepResult } from '../../src/jobs/reconcile';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { localExec, localSql } from '../setup/helpers';
import {
  auth,
  customer1,
  moveStatus,
  orderBody,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';
import { activePolicyVersion } from '../setup/payments';

useOrdersFixture();
const log = pino({ level: 'silent' });
const MINUTE = 60 * 1000;
const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
const NOTHING: SweepResult = {
  paymentsConfirmed: 0,
  paymentsFailed: 0,
  refundsProcessed: 0,
  refundsRequeued: 0,
  unrefundedOrders: 0,
  ordersSettled: 0,
  lateFeesPosted: 0,
};

beforeAll(() => {
  localExec(
    'do $$ begin delete from public.recon_items; delete from public.recon_exceptions; delete from public.recon_runs; end $$',
  );
});

/** A checkout the customer paid for at the provider whose confirmation never reached us: no confirm, no webhook. */
async function unconfirmedCheckout(fakeStatus: 'PENDING' | 'PAID' | 'FAILED') {
  const res = await api()
    .post('/api/checkout')
    .set(auth(customer1.token))
    .send({
      ...orderBody(),
      idempotencyKey: randomUUID(),
      policyVersion: await activePolicyVersion(storeId),
    });
  expect(res.status).toBe(201);
  const orderId = (res.body as { order: { id: string } }).order.id;
  await supabaseAdmin
    .from('fake_gateway_orders')
    .update({ status: fakeStatus })
    .eq('order_id', orderId)
    .throwOnError();
  const { data } = await supabaseAdmin
    .from('orders')
    .select('hold_expires_at')
    .eq('id', orderId)
    .single()
    .throwOnError();
  return { orderId, holdExpiresAt: new Date(data.hold_expires_at ?? Date.now()) };
}

async function paidOrderId(): Promise<string> {
  const res = await placeOrder(customer1);
  expect(res.status).toBe(201);
  return (res.body as { order: { id: string } }).order.id;
}

/** A store-cancelled paid order and its REQUESTED refund (whose refund.requested is in q_payments: no worker here). */
async function cancelledRefund() {
  const orderId = await paidOrderId();
  expect((await moveStatus(orderId, 'CANCELLED')).status).toBe(200);
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('id, amount_paise, payment:payments!inner (gateway_order_id)')
    .eq('order_id', orderId)
    .single()
    .throwOnError();
  return {
    orderId,
    refundId: data.id,
    amountPaise: data.amount_paise,
    gatewayOrderId: data.payment.gateway_order_id,
  };
}

const dropRefundJob = (refundId: string) =>
  localExec(`delete from pgmq.q_q_payments where message ->> 'aggregateId' = '${refundId}'`);

const refundEvents = async (refundId: string) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('actor')
      .eq('type', 'refund.requested')
      .eq('aggregate_id', refundId)
      .order('occurred_at')
      .throwOnError()
  ).data;

const ledgerCount = async (orderId: string, kind: string) =>
  (
    await supabaseAdmin
      .from('ledger_transactions')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', orderId)
      .eq('kind', kind)
      .throwOnError()
  ).count;

/** An order handed over by a path that skipped collect_order: COLLECTED, never settled. */
async function unsettledCollectedOrder(): Promise<string> {
  const orderId = await paidOrderId();
  localExec(`update public.orders set status = 'COLLECTED' where id = '${orderId}'`);
  return orderId;
}

describe('the schedule', () => {
  it('runs recon-sweep every ten minutes and recon-settlement nightly, both into q_reconciliation', async () => {
    const jobs = localSql<{ jobname: string; schedule: string }>(
      `select jobname, schedule from cron.job where jobname like 'recon-%' order by jobname`,
    );
    expect(jobs).toEqual([
      { jobname: 'recon-settlement', schedule: '7 22 * * *' },
      { jobname: 'recon-sweep', schedule: '*/10 * * * *' },
    ]);
    const { data: eventId } = await supabaseAdmin.rpc('emit_recon_sweep').throwOnError();
    const queued = localSql<{ type: string }>(
      `select message ->> 'type' as type from pgmq.q_q_reconciliation where message ->> 'eventId' = '${eventId}'`,
    );
    expect(queued).toEqual([{ type: 'recon.sweep' }]);
  });

  it('the handler runs a sweep for recon.sweep and ignores what it does not know', async () => {
    const warn = vi.spyOn(log, 'warn');
    const event = (type: string) => ({
      msgId: 1,
      attempt: 1,
      enqueuedAt: new Date().toISOString(),
      event: {
        eventId: randomUUID(),
        type,
        aggregateId: randomUUID(),
        storeId: null,
        payload: {},
        actor: { type: 'SCHEDULER' },
        requestId: null,
        occurredAt: new Date().toISOString(),
      },
    });
    const ctx = { log, signal: new AbortController().signal };
    await expect(reconcileHandler.handle(event('recon.sweep'), ctx)).resolves.toBeUndefined();
    await reconcileHandler.handle(event('recon.unknown'), ctx);
    expect(warn).toHaveBeenCalledWith(
      { eventType: 'recon.unknown' },
      'Reconciliation event not handled',
    );
    warn.mockRestore();
  });
});

describe('runSweeps', () => {
  // First: every later case leaves something for the sweeps to find.
  it('leaves a healthy database untouched', async () => {
    const collected = await paidOrderId();
    expect((await moveStatus(collected, 'PREPARING')).status).toBe(200);
    expect((await moveStatus(collected, 'READY')).status).toBe(200);
    expect((await moveStatus(collected, 'COLLECTED')).status).toBe(200);
    await cancelledRefund();
    const events = async () =>
      (
        await supabaseAdmin
          .from('domain_events')
          .select('id', { count: 'exact', head: true })
          .throwOnError()
      ).count;
    const before = await events();
    expect(await runSweeps(log, later(120))).toEqual(NOTHING);
    expect(await events()).toBe(before);
    const { count } = await supabaseAdmin
      .from('recon_exceptions')
      .select('id', { count: 'exact', head: true })
      .throwOnError();
    expect(count).toBe(0);
  });

  it('confirms a payment whose webhook was lost, once, as the reconciler', async () => {
    const { orderId, holdExpiresAt } = await unconfirmedCheckout('PAID');
    const at = new Date(holdExpiresAt.getTime() + MINUTE);
    expect((await runSweeps(log, at)).paymentsConfirmed).toBe(1);
    expect((await runSweeps(log, at)).paymentsConfirmed).toBe(0);
    const { data: payment } = await supabaseAdmin
      .from('payments')
      .select('state')
      .eq('order_id', orderId)
      .single()
      .throwOnError();
    expect(payment.state).toBe('PAID');
    expect(await ledgerCount(orderId, 'PAYMENT_CONFIRMED')).toBe(1);
    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('actor')
      .eq('aggregate_id', orderId)
      .contains('actor', { type: 'RECONCILER' })
      .throwOnError();
    expect(events.length).toBeGreaterThan(0);
  });

  it('marks a failed payment and leaves an abandoned one as it is', async () => {
    const failed = await unconfirmedCheckout('FAILED');
    const abandoned = await unconfirmedCheckout('PENDING');
    const at = new Date(
      Math.max(failed.holdExpiresAt.getTime(), abandoned.holdExpiresAt.getTime()) + MINUTE,
    );
    const first = await runSweeps(log, at);
    expect(first).toMatchObject({ paymentsConfirmed: 0, paymentsFailed: 1 });
    expect((await runSweeps(log, at)).paymentsFailed).toBe(0);
    const { data } = await supabaseAdmin
      .from('payments')
      .select('order_id, state')
      .in('order_id', [failed.orderId, abandoned.orderId])
      .throwOnError();
    const states = Object.fromEntries(data.map((row) => [row.order_id, row.state]));
    expect(states[failed.orderId]).toBe('FAILED');
    expect(states[abandoned.orderId]).not.toMatch(/PAID|FAILED/);
  });

  it('confirms a FAILED payment the customer then paid on the same provider order', async () => {
    const { orderId, holdExpiresAt } = await unconfirmedCheckout('FAILED');
    const at = new Date(holdExpiresAt.getTime() + MINUTE);
    expect((await runSweeps(log, at)).paymentsFailed).toBe(1);
    await supabaseAdmin
      .from('fake_gateway_orders')
      .update({ status: 'PAID' })
      .eq('order_id', orderId)
      .throwOnError();
    expect((await runSweeps(log, at)).paymentsConfirmed).toBe(1);
    const { data } = await supabaseAdmin
      .from('payments')
      .select('state')
      .eq('order_id', orderId)
      .single()
      .throwOnError();
    expect(data.state).toBe('PAID');
  });

  it('reaches every eligible payment, however many stay eligible ahead of it', async () => {
    // Abandoned ones (left by the cases above, and these) stay eligible each sweep; a page of one must not stall on them.
    await unconfirmedCheckout('PENDING');
    const paid = [
      await unconfirmedCheckout('PAID'),
      await unconfirmedCheckout('PAID'),
      await unconfirmedCheckout('PAID'),
    ];
    const at = new Date(Math.max(...paid.map((p) => p.holdExpiresAt.getTime())) + MINUTE);
    // Each page is progress reported to the health check (JobContext.active), so a long sweep never reads as stuck.
    const active = vi.fn();
    expect((await runSweeps(log, at, 1, active)).paymentsConfirmed).toBe(3);
    expect(active.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it('queues a REQUESTED refund again only once its job is gone', async () => {
    const { refundId } = await cancelledRefund();
    // Its job is still waiting: nothing to do.
    expect((await runSweeps(log, later(30))).refundsRequeued).toBe(0);
    dropRefundJob(refundId);
    expect((await runSweeps(log, later(30))).refundsRequeued).toBe(1);
    expect((await runSweeps(log, later(30))).refundsRequeued).toBe(0);
    const events = await refundEvents(refundId);
    expect(events).toHaveLength(2);
    expect(events[1]?.actor).toEqual({ type: 'RECONCILER' });
  });

  it('marks a PROCESSING refund the provider has paid, once', async () => {
    const { refundId, amountPaise, gatewayOrderId } = await cancelledRefund();
    await supabaseAdmin.rpc('begin_refund_attempt', { p_refund_id: refundId }).throwOnError();
    // The provider paid it; the job that asked never heard back.
    await gatewayFor('fake').refund({ gatewayOrderId, refundId, amountPaise, note: 'test' });
    // Under an hour: not looked up yet.
    expect((await runSweeps(log, later(30))).refundsProcessed).toBe(0);
    expect((await runSweeps(log, later(90))).refundsProcessed).toBe(1);
    expect((await runSweeps(log, later(90))).refundsProcessed).toBe(0);
    const { data } = await supabaseAdmin
      .from('refunds')
      .select('state')
      .eq('id', refundId)
      .single()
      .throwOnError();
    expect(data.state).toBe('PROCESSED');
    // The heal is the reconciler's own, not the worker's or the webhook's SYSTEM.
    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('actor')
      .eq('type', 'refund.processed')
      .eq('aggregate_id', refundId)
      .throwOnError();
    expect(events.map((e) => (e.actor as { type: string }).type)).toEqual(['RECONCILER']);
  });

  it('settles a COLLECTED order left unsettled for 15 minutes, once', async () => {
    const orderId = await unsettledCollectedOrder();
    expect((await runSweeps(log, later(5))).ordersSettled).toBe(0);
    expect((await runSweeps(log, later(16))).ordersSettled).toBe(1);
    expect((await runSweeps(log, later(16))).ordersSettled).toBe(0);
    expect(await ledgerCount(orderId, 'ORDER_SETTLED')).toBe(1);
  });

  it('records a paid order cancelled with no refund as an exception, with an error line, and never heals it', async () => {
    const orderId = await paidOrderId();
    localExec(`update public.orders set status = 'CANCELLED' where id = '${orderId}'`);
    const error = vi.spyOn(log, 'error');
    expect((await runSweeps(log)).unrefundedOrders).toBe(1);
    expect((await runSweeps(log)).unrefundedOrders).toBe(0);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ orderId }),
      'Paid order closed without a refund',
    );
    error.mockRestore();
    const { data } = await supabaseAdmin
      .from('recon_exceptions')
      .select('kind')
      .eq('order_id', orderId)
      .throwOnError();
    expect(data).toEqual([{ kind: 'PAID_ORDER_NOT_REFUNDED' }]);
    const { count } = await supabaseAdmin
      .from('refunds')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', orderId)
      .throwOnError();
    expect(count).toBe(0);
  });

  it('two reconcilers sweeping together act once', async () => {
    const { orderId: paid, holdExpiresAt } = await unconfirmedCheckout('PAID');
    const { refundId } = await cancelledRefund();
    dropRefundJob(refundId);
    const unsettled = await unsettledCollectedOrder();
    const at = new Date(Math.max(holdExpiresAt.getTime(), Date.now() + 16 * MINUTE) + MINUTE);

    const [a, b] = await Promise.all([runSweeps(log, at), runSweeps(log, at)]);
    expect(a.ordersSettled + b.ordersSettled).toBe(1);
    expect(a.refundsRequeued + b.refundsRequeued).toBe(1);
    expect(await ledgerCount(paid, 'PAYMENT_CONFIRMED')).toBe(1);
    expect(await ledgerCount(unsettled, 'ORDER_SETTLED')).toBe(1);
    expect(await refundEvents(refundId)).toHaveLength(2);
  });
});
