// P5 PR 11: processRefund branches the happy-path suite (refunds.test.ts) leaves out: the provider already holds the
// refund, answers PENDING, or FAILED. Destructive (local only).
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { processRefund } from '../../src/services/payment.service';
import { RetryableError } from '../../src/utils/errors';
import { supabaseAdmin } from '../../src/utils/supabase';
import { menuItem, moveStatus, customer1, placeOrder, useOrdersFixture } from '../setup/orders';

useOrdersFixture();
const log = pino({ level: 'silent' });
afterEach(() => vi.restoreAllMocks());

async function cancelledPaidOrder() {
  const res = await placeOrder(customer1, {
    items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
  });
  expect(res.status).toBe(201);
  expect((await moveStatus(res.body.order.id, 'CANCELLED')).status).toBe(200);
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('id, amount_paise')
    .eq('order_id', res.body.order.id)
    .single()
    .throwOnError();
  return data;
}

const row = async (id: string) =>
  (
    await supabaseAdmin
      .from('refunds')
      .select('state, attempts, gateway_refund_id')
      .eq('id', id)
      .single()
      .throwOnError()
  ).data;

describe('processRefund', () => {
  it('a refund the provider already holds is adopted, never created twice', async () => {
    const { id, amount_paise } = await cancelledPaidOrder();
    const gateway = gatewayFor('fake');
    vi.spyOn(gateway, 'getRefund').mockResolvedValue({
      refundId: id,
      gatewayRefundId: 'rf_existing',
      status: 'PROCESSED',
      amountPaise: amount_paise,
    });
    const create = vi.spyOn(gateway, 'refund');
    await processRefund(id, 1, log);
    expect(create).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({ state: 'PROCESSED', gateway_refund_id: 'rf_existing' });
  });

  it('logs "Refund processed" once with its reason, and nothing for a repeated job', async () => {
    const { id, amount_paise } = await cancelledPaidOrder();
    const info = vi.spyOn(log, 'info');
    await processRefund(id, 1, log);
    await processRefund(id, 2, log);
    const lines = info.mock.calls.filter((call) => call[1] === 'Refund processed');
    expect(lines).toEqual([
      [
        { refundId: id, reason: 'STORE_CANCELLED', amountPaise: amount_paise },
        'Refund processed',
      ],
    ]);
  });

  it('PENDING at the provider leaves the refund PROCESSING for the webhook, without failing the job', async () => {
    const { id, amount_paise } = await cancelledPaidOrder();
    vi.spyOn(gatewayFor('fake'), 'getRefund').mockResolvedValue({
      refundId: id,
      gatewayRefundId: 'rf_pending',
      status: 'PENDING',
      amountPaise: amount_paise,
    });
    await expect(processRefund(id, 1, log)).resolves.toBeUndefined();
    expect(await row(id)).toMatchObject({
      state: 'PROCESSING',
      attempts: 1,
      gateway_refund_id: null,
    });
  });

  it('FAILED at the provider is retried like a thrown error', async () => {
    const { id, amount_paise } = await cancelledPaidOrder();
    vi.spyOn(gatewayFor('fake'), 'getRefund').mockResolvedValue({
      refundId: id,
      gatewayRefundId: 'rf_failed',
      status: 'FAILED',
      amountPaise: amount_paise,
    });
    await expect(processRefund(id, 1, log)).rejects.toBeInstanceOf(RetryableError);
    expect(await row(id)).toMatchObject({ state: 'REQUESTED', attempts: 1 });
  });

  it('a refund id that is not a row is ignored', async () => {
    await expect(processRefund(randomUUID(), 1, log)).resolves.toBeUndefined();
  });
});
