// P5 PR 21: the nightly settlement match. A clean day matches entirely; matched fees post with their GST; each injected
// mismatch (and a ledger violation) is caught and named; a run repeated for the same day changes nothing.
// Destructive (local only): it empties the fake provider's table so the day holds only this file's orders.
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { FAKE_SETTLEMENT_PAGE } from '../../src/integrations/payments/fake';
import { GATEWAY_FEE_GST_BPS, reconcileSettlement, runSweeps } from '../../src/jobs/reconcile';
import { processRefund } from '../../src/services/payment.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { localExec } from '../setup/helpers';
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
/** Today in India: the day the fake and our payments both stamp now. */
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

const clearRuns = () =>
  localExec(
    'do $$ begin delete from public.recon_items; delete from public.recon_exceptions; delete from public.recon_runs; end $$',
  );

beforeAll(() => {
  // Earlier files' fake orders outlive their payments (the demo reset leaves the fake's table): each would be MISSING_OURS.
  localExec('delete from public.fake_gateway_orders');
});
beforeEach(clearRuns);

async function paidOrder() {
  const res = await placeOrder(customer1);
  expect(res.status).toBe(201);
  const orderId = (res.body as { order: { id: string } }).order.id;
  const { data } = await supabaseAdmin
    .from('payments')
    .select('gateway_order_id, amount_paise')
    .eq('order_id', orderId)
    .single()
    .throwOnError();
  return { orderId, gatewayOrderId: data.gateway_order_id, amountPaise: data.amount_paise };
}

const integrity = async () => (await supabaseAdmin.rpc('ledger_integrity').throwOnError()).data;

describe('reconcileSettlement', () => {
  it('matches a clean day entirely: payments and a processed refund, no exceptions', async () => {
    await paidOrder();
    const cancelled = await paidOrder();
    expect((await moveStatus(cancelled.orderId, 'CANCELLED')).status).toBe(200);
    const { data: refund } = await supabaseAdmin
      .from('refunds')
      .select('id')
      .eq('order_id', cancelled.orderId)
      .single()
      .throwOnError();
    await processRefund(refund.id, 1, log);

    const recorded = await reconcileSettlement(today(), log, 'fake');
    expect(recorded).toMatchObject({ matched: 3, mismatched: 0, feePaise: 0, exceptions: [] });
    const { data: items } = await supabaseAdmin
      .from('recon_items')
      .select('kind, status')
      .eq('run_id', recorded?.runId ?? '')
      .throwOnError();
    expect(items.map((item) => `${item.kind}:${item.status}`).sort()).toEqual([
      'PAYMENT:MATCHED',
      'PAYMENT:MATCHED',
      'REFUND:MATCHED',
    ]);
    expect(await integrity()).toEqual([]);
  });

  it('posts a matched payment’s fee and the GST on it to GATEWAY_FEES', async () => {
    const { orderId, gatewayOrderId } = await paidOrder();
    await supabaseAdmin
      .from('fake_gateway_orders')
      .update({ fee_paise: 500 })
      .eq('id', gatewayOrderId)
      .throwOnError();
    const gst = Math.round((500 * GATEWAY_FEE_GST_BPS) / 10_000);

    const recorded = await reconcileSettlement(today(), log, 'fake');
    expect(recorded?.feePaise).toBe(500 + gst);
    const { data: tx } = await supabaseAdmin
      .from('ledger_transactions')
      .select('id, external_ref, ledger_entries (direction, amount_paise, ledger_accounts (type))')
      .eq('order_id', orderId)
      .eq('kind', 'GATEWAY_FEE')
      .throwOnError();
    expect(tx).toHaveLength(1);
    expect(tx[0]?.external_ref).toBe(gatewayOrderId);
    const lines = (tx[0]?.ledger_entries ?? [])
      .map((e) => `${e.ledger_accounts.type}:${e.direction}:${e.amount_paise}`)
      .sort();
    expect(lines).toEqual([
      `GATEWAY_CLEARING:CREDIT:${500 + gst}`,
      'GATEWAY_FEES:DEBIT:500',
      `GATEWAY_FEES:DEBIT:${gst}`,
    ]);
  });

  it('matches a line on the day we confirmed it, whatever earlier time the provider stamped on it', async () => {
    // Razorpay stamps creation times: a payment made just before midnight and paid after it, a refund made days before
    // it was processed (review of #327).
    const paid = await paidOrder();
    const cancelled = await paidOrder();
    expect((await moveStatus(cancelled.orderId, 'CANCELLED')).status).toBe(200);
    const { data: refund } = await supabaseAdmin
      .from('refunds')
      .select('id')
      .eq('order_id', cancelled.orderId)
      .single()
      .throwOnError();
    await processRefund(refund.id, 1, log);
    const fake = gatewayFor('fake');
    const report = fake.listSettlements.bind(fake);
    const dayStart = new Date(`${today()}T00:00:00+05:30`).getTime();
    const hour = 60 * 60 * 1000;
    vi.spyOn(fake, 'listSettlements').mockImplementation(async (range) =>
      (await report(range)).map((item) =>
        item.kind === 'REFUND'
          ? { ...item, settledAt: new Date(dayStart - 72 * hour).toISOString() }
          : item.gatewayOrderId === paid.gatewayOrderId
            ? { ...item, feePaise: 500, settledAt: new Date(dayStart - hour).toISOString() }
            : item,
      ),
    );
    try {
      const recorded = await reconcileSettlement(today(), log, 'fake');
      // Earlier tests' orders of today match too: only this test's two lines are checked.
      const { data: items } = await supabaseAdmin
        .from('recon_items')
        .select('kind, status, gateway_order_id, refund_id')
        .eq('run_id', recorded?.runId ?? '')
        .throwOnError();
      const ours = items.filter(
        (i) => i.gateway_order_id === paid.gatewayOrderId || i.refund_id === refund.id,
      );
      expect(ours.map((i) => `${i.kind}:${i.status}`).sort()).toEqual([
        'PAYMENT:MATCHED',
        'REFUND:MATCHED',
      ]);
      const { data: fee } = await supabaseAdmin
        .from('ledger_transactions')
        .select('id')
        .eq('order_id', paid.orderId)
        .eq('kind', 'GATEWAY_FEE')
        .throwOnError();
      expect(fee).toHaveLength(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('catches and names each injected mismatch and a ledger violation; a repeated run changes nothing', async () => {
    // MISSING_OURS: the provider settled an order we never made.
    const { data: stranger } = await supabaseAdmin
      .from('fake_gateway_orders')
      .insert({
        order_id: randomUUID(),
        amount_paise: 12_300,
        status: 'PAID',
        return_url: 'http://localhost/return',
        notify_url: 'http://localhost/notify',
        expires_at: new Date().toISOString(),
      })
      .select('id')
      .single()
      .throwOnError();
    // MISSING_THEIRS: ours is paid today; the provider has it days ago, outside the day and its lag.
    const theirsLost = await paidOrder();
    await supabaseAdmin
      .from('fake_gateway_orders')
      .update({ paid_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString() })
      .eq('id', theirsLost.gatewayOrderId)
      .throwOnError();
    // AMOUNT_MISMATCH: the provider settled another amount.
    const wrongAmount = await paidOrder();
    await supabaseAdmin
      .from('fake_gateway_orders')
      .update({ amount_paise: wrongAmount.amountPaise + 100 })
      .eq('id', wrongAmount.gatewayOrderId)
      .throwOnError();
    // STATE_MISMATCH: paid at the provider, never confirmed here (a lost webhook the sweep has not reached yet).
    const checkout = await api()
      .post('/api/checkout')
      .set(auth(customer1.token))
      .send({
        ...orderBody(),
        idempotencyKey: randomUUID(),
        policyVersion: await activePolicyVersion(storeId),
      });
    expect(checkout.status).toBe(201);
    const unconfirmedId = (checkout.body as { order: { id: string } }).order.id;
    const { data: unconfirmed } = await supabaseAdmin
      .from('fake_gateway_orders')
      .update({ status: 'PAID' })
      .eq('order_id', unconfirmedId)
      .select('id')
      .single()
      .throwOnError();
    // ORDER_FUNDS_MISMATCH: an order handed over by a path that never settled it.
    const unsettled = await paidOrder();
    localExec(`update public.orders set status = 'COLLECTED' where id = '${unsettled.orderId}'`);

    // A refund of ours the provider reports on another of its orders: not that order's (MISSING_OURS), and ours unseen
    // on its own (MISSING_THEIRS); matching by the refund id alone would call it MATCHED.
    const moved = await paidOrder();
    expect((await moveStatus(moved.orderId, 'CANCELLED')).status).toBe(200);
    const { data: movedRefund } = await supabaseAdmin
      .from('refunds')
      .select('id')
      .eq('order_id', moved.orderId)
      .single()
      .throwOnError();
    await processRefund(movedRefund.id, 1, log);
    const host = await paidOrder();
    localExec(
      `do $$ begin
         update public.fake_gateway_orders
            set refunds = (select refunds from public.fake_gateway_orders where id = '${moved.gatewayOrderId}')
          where id = '${host.gatewayOrderId}';
         update public.fake_gateway_orders set refunds = '{}' where id = '${moved.gatewayOrderId}';
       end $$`,
    );

    const error = vi.spyOn(log, 'error');
    const recorded = await reconcileSettlement(today(), log, 'fake');
    expect(recorded).not.toBeNull();
    const { data: exceptions } = await supabaseAdmin
      .from('recon_exceptions')
      .select('kind, detail')
      .eq('run_id', recorded?.runId ?? '')
      .throwOnError();
    const found = (kind: string, ref: string) =>
      exceptions.some(
        (e) => e.kind === kind && Object.values(e.detail as Record<string, unknown>).includes(ref),
      );
    expect(found('MISSING_OURS', stranger.id)).toBe(true);
    expect(found('MISSING_THEIRS', theirsLost.gatewayOrderId)).toBe(true);
    expect(found('AMOUNT_MISMATCH', wrongAmount.gatewayOrderId)).toBe(true);
    expect(found('STATE_MISMATCH', unconfirmed.id)).toBe(true);
    expect(found('ORDER_FUNDS_MISMATCH', unsettled.orderId)).toBe(true);
    expect(found('MISSING_OURS', movedRefund.id)).toBe(true);
    expect(found('MISSING_THEIRS', movedRefund.id)).toBe(true);
    // One error line per exception recorded, for the alarm.
    const lines = error.mock.calls.filter((call) => call[1] === 'Reconciliation exception');
    expect(lines).toHaveLength(exceptions.length);
    error.mockRestore();

    const counts = async () =>
      Promise.all(
        ['recon_items', 'recon_exceptions', 'recon_runs', 'ledger_transactions'].map(
          async (table) =>
            (
              await supabaseAdmin
                .from(table as 'recon_items')
                .select('*', { count: 'exact', head: true })
                .throwOnError()
            ).count,
        ),
      );
    const before = await counts();
    expect(await reconcileSettlement(today(), log, 'fake')).toBeNull();
    expect(await counts()).toEqual(before);
  });

  it('reads the fake report past the Data API row cap', async () => {
    const rows = FAKE_SETTLEMENT_PAGE + 1;
    localExec(
      `insert into public.fake_gateway_orders (order_id, amount_paise, status, return_url, notify_url, expires_at, paid_at)
       select gen_random_uuid(), 100, 'PAID', 'http://x', 'http://x', now(), now() from generate_series(1, ${rows})`,
    );
    try {
      const now = Date.now();
      const report = await gatewayFor('fake').listSettlements({
        from: new Date(now - 60 * 60 * 1000),
        to: new Date(now + 60 * 60 * 1000),
      });
      expect(report.filter((item) => item.kind === 'PAYMENT').length).toBeGreaterThanOrEqual(rows);
    } finally {
      localExec("delete from public.fake_gateway_orders where return_url = 'http://x'");
    }
  });

  // The provider took its fee whatever our state was: once the sweep confirms the payment, the fee posts, once.
  it('posts the fee of a payment the match found unconfirmed once the sweep confirms it, and closes its exception', async () => {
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
      .update({ status: 'PAID', fee_paise: 300 })
      .eq('order_id', orderId)
      .throwOnError();
    const fees = async () =>
      (
        await supabaseAdmin
          .from('ledger_transactions')
          .select('id', { count: 'exact', head: true })
          .eq('order_id', orderId)
          .eq('kind', 'GATEWAY_FEE')
          .throwOnError()
      ).count;

    const recorded = await reconcileSettlement(today(), log, 'fake');
    expect(recorded?.exceptions).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'STATE_MISMATCH', orderId })]),
    );
    expect(await fees()).toBe(0);
    // Earlier cases leave a violation of their own on purpose: this fee must add none.
    const before = await integrity();

    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('hold_expires_at')
      .eq('id', orderId)
      .single()
      .throwOnError();
    const after = new Date(new Date(order.hold_expires_at ?? '').getTime() + 60 * 1000);
    // Two reconcilers sweeping together post it once and count it once. Earlier cases leave unconfirmed checkouts of
    // their own; only this one has a fee.
    const [one, two] = await Promise.all([runSweeps(log, after), runSweeps(log, after)]);
    expect(one.lateFeesPosted + two.lateFeesPosted).toBe(1);
    const { data: payment } = await supabaseAdmin
      .from('payments')
      .select('state')
      .eq('order_id', orderId)
      .single()
      .throwOnError();
    expect(payment.state).toBe('PAID');
    expect(await fees()).toBe(1);
    expect((await runSweeps(log, after)).lateFeesPosted).toBe(0);
    expect(await fees()).toBe(1);
    const { data: exception } = await supabaseAdmin
      .from('recon_exceptions')
      .select('resolved_at, resolution_note')
      .eq('order_id', orderId)
      .eq('kind', 'STATE_MISMATCH')
      .single()
      .throwOnError();
    expect(exception.resolved_at).not.toBeNull();
    const added = (await integrity()).filter(
      (v) => !before.some((b) => b.violation === v.violation && b.ref_id === v.ref_id),
    );
    expect(added).toEqual([]);
  });

  it('does nothing without a provider', async () => {
    expect(await reconcileSettlement(today(), log, 'none')).toBeNull();
    const { count } = await supabaseAdmin
      .from('recon_runs')
      .select('id', { count: 'exact', head: true })
      .throwOnError();
    expect(count).toBe(0);
  });

  it('recon.settlement names yesterday in India', async () => {
    const { data: eventId } = await supabaseAdmin
      .rpc('emit_recon_settlement', { p_now: '2026-12-21T20:00:00Z' })
      .throwOnError();
    const { data } = await supabaseAdmin
      .from('domain_events')
      .select('payload')
      .eq('id', eventId)
      .single()
      .throwOnError();
    // 20:00 UTC is 01:30 on the 22nd in India: yesterday there is the 21st.
    expect(data.payload).toEqual({ day: '2026-12-21' });
  });

  // A night whose tick never ran (a release's fence at 03:37, the host down) is asked for again on the nights after.
  // Whatever runs exist: only the reconciler knows its provider (a staging switch of provider needs its own run).
  async function emitted(args: { p_now: string; p_catch_up?: boolean }) {
    const before = new Date().toISOString();
    await supabaseAdmin.rpc('emit_recon_settlement', args).throwOnError();
    const { data } = await supabaseAdmin
      .from('domain_events')
      .select('payload')
      .eq('type', 'recon.settlement')
      .gte('occurred_at', before)
      .throwOnError();
    return data.map((e) => (e.payload as { day: string }).day).sort();
  }

  it('recon.settlement asks again for the three days before yesterday, whatever runs exist', async () => {
    localExec("insert into public.recon_runs (provider, day) values ('fake', '2026-11-19')");
    // Yesterday is the 21st; the 18th to the 20th come again, the 19th too (another provider may not have its run).
    expect(await emitted({ p_now: '2026-11-21T20:00:00Z' })).toEqual([
      '2026-11-18',
      '2026-11-19',
      '2026-11-20',
      '2026-11-21',
    ]);
  });

  it('a one-day replay by hand queues only the day it names', async () => {
    expect(await emitted({ p_now: '2026-11-21T20:00:00Z', p_catch_up: false })).toEqual([
      '2026-11-21',
    ]);
  });

  it("another provider's run of a day does not stand for this provider's", async () => {
    localExec("insert into public.recon_runs (provider, day) values ('razorpay', '2026-11-16')");
    const report = vi.spyOn(gatewayFor('fake'), 'listSettlements').mockResolvedValue([]);
    try {
      expect(await reconcileSettlement('2026-11-16', log, 'fake')).not.toBeNull();
      expect(report).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('skips a day already matched for the provider without asking the provider again', async () => {
    // Only record_settlement writes runs; the test stands in for it as the owner.
    localExec("insert into public.recon_runs (provider, day) values ('fake', '2026-11-17')");
    const report = vi.spyOn(gatewayFor('fake'), 'listSettlements');
    try {
      expect(await reconcileSettlement('2026-11-17', log, 'fake')).toBeNull();
      expect(report).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
