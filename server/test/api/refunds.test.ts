// P5 PRs 07 and 11: request_refund (never more than was paid, never for an unpaid order) and the refund job (looked up
// at the provider before it is created, retried with backoff, given up as MANUAL_REVIEW). Destructive (local only).
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { paymentsHandler } from '../../src/jobs/payments';
import type { DomainEvent } from '../../src/jobs/runner';
import { REFUND_MAX_ATTEMPTS } from '../../src/services/payment.service';
import { IntegrationError, RetryableError } from '../../src/utils/errors';
import type { Enums } from '../../src/types/database';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  auth,
  customer1,
  menuItem,
  moveStatus,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();

const log = pino({ level: 'silent' });

/** A paid order, placed and still live: its id and total. */
async function placedOrder() {
  const res = await placeOrder(customer1, {
    items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 2 }],
  });
  expect(res.status).toBe(201);
  const { data } = await supabaseAdmin
    .from('orders')
    .select('id, total_paise')
    .eq('id', res.body.order.id)
    .single()
    .throwOnError();
  return data;
}

/**
 * A paid order the store then cancelled: what a refund is for. cancel_order asked for all of it (STORE_CANCELLED);
 * returns the order and that refund's id, the job's to carry out.
 */
async function paidOrder() {
  const order = await placedOrder();
  expect((await moveStatus(order.id, 'CANCELLED')).status).toBe(200);
  const { data: refund } = await supabaseAdmin
    .from('refunds')
    .select('id, amount_paise, reason')
    .eq('order_id', order.id)
    .single()
    .throwOnError();
  expect(refund).toMatchObject({ amount_paise: order.total_paise, reason: 'STORE_CANCELLED' });
  return { ...order, refundId: refund.id };
}

const requestRefund = (orderId: string, amountPaise: number) =>
  supabaseAdmin.rpc('request_refund', {
    p_order_id: orderId,
    p_amount_paise: amountPaise,
    p_reason: 'STORE_CANCELLED',
  });

async function refundRow(refundId: string) {
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('state, attempts, gateway_refund_id, last_error, processed_at, amount_paise')
    .eq('id', refundId)
    .single()
    .throwOnError();
  return data;
}

async function balance(type: Enums<'ledger_account_type'>) {
  const { data } = await supabaseAdmin
    .from('ledger_balances')
    .select('balance_paise')
    .eq('type', type)
    .single()
    .throwOnError();
  return data.balance_paise ?? 0;
}

/** The q_payments handler on refund.requested, as the worker delivers it. */
const runRefundJob = (refundId: string, attempt = 1) =>
  paymentsHandler.handle(
    {
      msgId: 1,
      attempt,
      enqueuedAt: new Date().toISOString(),
      event: {
        eventId: randomUUID(),
        type: 'refund.requested',
        aggregateId: refundId,
        storeId,
        payload: {},
        actor: null,
        requestId: null,
        occurredAt: new Date().toISOString(),
      } satisfies DomainEvent<unknown>,
    },
    { log, signal: new AbortController().signal },
  );

async function providerRefunds(orderId: string) {
  const { data } = await supabaseAdmin
    .from('fake_gateway_orders')
    .select('refunds')
    .eq('order_id', orderId)
    .single()
    .throwOnError();
  return Object.keys(data.refunds as object);
}

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  const { data } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
  expect(data, 'ledger_integrity() after every refund here').toEqual([]);
});

describe('request_refund', () => {
  it('two requests that together exceed the payment: one is refused; the cancel refunds exactly the rest', async () => {
    const order = await placedOrder();
    const part = Math.ceil(order.total_paise * 0.6);
    const results = await Promise.all([
      requestRefund(order.id, part),
      requestRefund(order.id, part),
    ]);
    const refused = results.filter((r) => r.error);
    expect(results.filter((r) => !r.error)).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.error).toMatchObject({ code: 'P0001', message: 'REFUND_EXCEEDS_PAYMENT' });
    expect(JSON.parse(refused[0]?.error?.details ?? '{}')).toMatchObject({
      refundablePaise: order.total_paise - part,
    });
    // The store cancels: cancel_order asks for what is left, never more.
    expect((await moveStatus(order.id, 'CANCELLED')).status).toBe(200);
    const { data: asked } = await supabaseAdmin
      .from('refunds')
      .select('amount_paise')
      .eq('order_id', order.id)
      .throwOnError();
    expect(asked.map((r) => r.amount_paise).sort((x, y) => x - y)).toEqual(
      [order.total_paise - part, part].sort((x, y) => x - y),
    );
    const { data } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
    expect(data).toEqual([]);
  });

  it('refuses an order that was never paid, and asks nothing', async () => {
    const res = await api()
      .post('/api/checkout')
      .set(auth(customer1.token))
      .send({
        storeId,
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
        idempotencyKey: randomUUID(),
        policyVersion: 0,
        customerPhone: '9876543210',
      });
    const { error } = await requestRefund(res.body.order.id, 100);
    expect(error).toMatchObject({ code: 'P0001', message: 'PAYMENT_NOT_PAID' });
    const { data } = await supabaseAdmin
      .from('refunds')
      .select('id')
      .eq('order_id', res.body.order.id)
      .throwOnError();
    expect(data).toEqual([]);
  });
});

describe('the refund job', () => {
  it('refunds once, however often it runs, and the owner sees it with its reference', async () => {
    const order = await paidOrder();
    const { refundId } = order;
    const payableBefore = await balance('REFUNDS_PAYABLE');
    await runRefundJob(refundId);
    await runRefundJob(refundId, 2);
    expect(await providerRefunds(order.id)).toEqual([refundId]);
    const refund = await refundRow(refundId);
    expect(refund).toMatchObject({ state: 'PROCESSED', attempts: 1 });
    expect(refund.gateway_refund_id).toEqual(expect.any(String));
    expect(await balance('REFUNDS_PAYABLE')).toBe(payableBefore - order.total_paise);
    const { data: payment } = await supabaseAdmin
      .from('payments')
      .select('state, refunded_paise')
      .eq('order_id', order.id)
      .single()
      .throwOnError();
    expect(payment).toEqual({ state: 'REFUNDED', refunded_paise: order.total_paise });
    const { data: processed } = await supabaseAdmin
      .from('domain_events')
      .select('id')
      .eq('type', 'refund.processed')
      .eq('aggregate_id', refundId)
      .throwOnError();
    expect(processed).toHaveLength(1);

    const res = await api().get(`/api/orders/${order.id}`).set(auth(customer1.token));
    expect(res.body.order.refunds).toEqual([
      {
        amountPaise: order.total_paise,
        state: 'PROCESSED',
        reason: 'STORE_CANCELLED',
        reference: refund.gateway_refund_id,
        requestedAt: expect.any(String),
        processedAt: expect.any(String),
      },
    ]);
  });

  it('the provider refuses twice, then accepts: retried with backoff, one refund at the provider', async () => {
    const order = await paidOrder();
    const { refundId } = order;
    const gateway = gatewayFor('fake');
    const real = gateway.refund.bind(gateway);
    const refund = vi
      .spyOn(gateway, 'refund')
      .mockRejectedValueOnce(
        new IntegrationError('fake', 'refund', true, { cause: new Error('timeout') }),
      )
      .mockRejectedValueOnce(
        new IntegrationError('fake', 'refund', false, { cause: new Error('refused') }),
      )
      .mockImplementation(real);

    await expect(runRefundJob(refundId, 1)).rejects.toBeInstanceOf(RetryableError);
    expect(await refundRow(refundId)).toMatchObject({ state: 'REQUESTED', attempts: 1 });
    await expect(runRefundJob(refundId, 2)).rejects.toBeInstanceOf(RetryableError);
    expect((await refundRow(refundId)).last_error).toMatch(/IntegrationError/);
    await runRefundJob(refundId, 3);
    expect(await refundRow(refundId)).toMatchObject({
      state: 'PROCESSED',
      attempts: 3,
      last_error: null,
    });
    expect(refund).toHaveBeenCalledTimes(3);
    expect(await providerRefunds(order.id)).toEqual([refundId]);
  });

  it('the last attempt gives up: MANUAL_REVIEW, and the money is still owed in REFUNDS_PAYABLE', async () => {
    const order = await paidOrder();
    const { refundId } = order;
    const payable = await balance('REFUNDS_PAYABLE');
    vi.spyOn(gatewayFor('fake'), 'refund').mockRejectedValue(
      new IntegrationError('fake', 'refund', true, { cause: new Error('timeout') }),
    );
    // The last delivery the runner makes: no throw, so it is not dead-lettered on top.
    await expect(runRefundJob(refundId, REFUND_MAX_ATTEMPTS)).resolves.toBeUndefined();
    expect((await refundRow(refundId)).state).toBe('MANUAL_REVIEW');
    expect(await balance('REFUNDS_PAYABLE')).toBe(payable);
    // Given up stays given up: another delivery does nothing.
    await runRefundJob(refundId, REFUND_MAX_ATTEMPTS);
    expect(await providerRefunds(order.id)).toEqual([]);
  });

  // The demo reset wipes refunds while their queued jobs stay: such a job ends quietly, not dead-lettered.
  it('a job for a refund that no longer exists does nothing and does not fail', async () => {
    await expect(runRefundJob(randomUUID())).resolves.toBeUndefined();
  });

  it('the q_payments handler runs at most REFUND_MAX_ATTEMPTS times, backing off from 5 minutes to 6 hours', () => {
    expect(paymentsHandler).toMatchObject({
      queue: 'q_payments',
      maxAttempts: REFUND_MAX_ATTEMPTS,
      backoff: { baseSec: 300, maxSec: 21_600 },
    });
  });
});
