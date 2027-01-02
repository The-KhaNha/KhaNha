import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { invalidate } from '../../src/utils/cache';
import { env } from '../../src/utils/env';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError, type TestUser } from '../setup/helpers';
import { auth, customer1, menuItem, moveStatus, storeId, useOrdersFixture } from '../setup/orders';

// Payments off (flag pay_at_counter, docs/PAYMENTS.md "Paying at the counter"): an order is placed with no payment and
// paid at the counter, as before online payment. Never on production.
useOrdersFixture();

const TRACKED = 'Blueberry Muffin';

const body = (overrides: Record<string, unknown> = {}) => ({
  storeId,
  customerPhone: '9876543210',
  items: [{ menuItemId: menuItem(TRACKED).id, quantity: 1 }],
  idempotencyKey: randomUUID(),
  policyVersion: 0,
  ...overrides,
});

const checkout = (user: TestUser, payload: Record<string, unknown>) =>
  api().post('/api/checkout').set(auth(user.token)).send(payload);

const quote = (user: TestUser) =>
  api()
    .post('/api/checkout/quote')
    .set(auth(user.token))
    .send({ storeId, items: [{ menuItemId: menuItem(TRACKED).id, quantity: 1 }] });

async function flag(enabled: boolean, storeIds?: string[]): Promise<void> {
  await supabaseAdmin
    .from('feature_flags')
    .update({ enabled, rules: storeIds ? { storeIds } : {} })
    .eq('key', 'pay_at_counter')
    .throwOnError();
  invalidate();
}

async function setStock(stock: number | null): Promise<void> {
  await supabaseAdmin
    .from('menu_items')
    .update({ stock_quantity: stock })
    .eq('id', menuItem(TRACKED).id)
    .throwOnError();
}

async function stock(): Promise<number | null> {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .select('stock_quantity')
    .eq('id', menuItem(TRACKED).id)
    .single()
    .throwOnError();
  return data.stock_quantity;
}

/** What money left a trace for an order: payments, refunds and ledger transactions. */
async function moneyFor(orderId: string) {
  const [payments, refunds, ledger] = await Promise.all([
    supabaseAdmin.from('payments').select('id').eq('order_id', orderId).throwOnError(),
    supabaseAdmin.from('refunds').select('id').eq('order_id', orderId).throwOnError(),
    supabaseAdmin.from('ledger_transactions').select('id').eq('order_id', orderId).throwOnError(),
  ]);
  return {
    payments: payments.data?.length,
    refunds: refunds.data?.length,
    ledger: ledger.data?.length,
  };
}

async function orderRow(id: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('status, payment_status, paid_at, pickup_token, hold_expires_at, settled_at')
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}

const saved = { appEnv: env.APP_ENV, provider: env.PAYMENT_PROVIDER };

afterEach(async () => {
  env.APP_ENV = saved.appEnv;
  env.PAYMENT_PROVIDER = saved.provider;
  vi.restoreAllMocks();
  await flag(false);
  await setStock(null);
});

describe('POST /api/checkout with payments off (pay_at_counter)', () => {
  it('places the order unpaid, with its token and stock, and no payment, refund or ledger entry', async () => {
    await setStock(5);
    await flag(true);
    const create = vi.spyOn(gatewayFor('fake'), 'createOrder');

    const res = await checkout(customer1, body());
    expect(res.status).toBe(201);
    expect(res.body.payment).toBeNull();
    const id: string = res.body.order.id;
    expect(res.body.order.status).toBe('PLACED');
    expect(create).not.toHaveBeenCalled();

    const row = await orderRow(id);
    expect(row).toMatchObject({
      status: 'PLACED',
      payment_status: 'PENDING',
      paid_at: null,
      hold_expires_at: null,
    });
    expect(row.pickup_token).toBeTruthy();
    expect(await stock()).toBe(4);
    expect(await moneyFor(id)).toEqual({ payments: 0, refunds: 0, ledger: 0 });

    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('type, payload')
      .eq('aggregate_id', id)
      .throwOnError();
    expect(events?.map((e) => e.type)).toContain('order.placed');
    expect(events?.find((e) => e.type === 'order.placed')?.payload).toMatchObject({
      payAtCounter: true,
    });
    expect(events?.map((e) => e.type)).not.toContain('payment.confirmed');
  });

  it('answers a replay with the same placed order, once', async () => {
    await flag(true);
    const payload = body();
    const first = await checkout(customer1, payload);
    const again = await checkout(customer1, payload);
    expect(again.status).toBe(201);
    expect(again.body.order.id).toBe(first.body.order.id);
    expect(again.body.payment).toBeNull();
  });

  it('cancels with no refund and gives the stock back; collected, it is settled with no ledger entry', async () => {
    await setStock(5);
    await flag(true);
    const cancelled = (await checkout(customer1, body())).body.order.id as string;
    expect((await moveStatus(cancelled, 'CANCELLED')).status).toBe(200);
    expect((await orderRow(cancelled)).status).toBe('CANCELLED');
    expect(await stock()).toBe(5);
    expect(await moneyFor(cancelled)).toEqual({ payments: 0, refunds: 0, ledger: 0 });

    const collected = (await checkout(customer1, body())).body.order.id as string;
    for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
      expect((await moveStatus(collected, status)).status).toBe(200);
    const { error } = await supabaseAdmin.rpc('post_order_settled', { p_order_id: collected });
    expect(error).toBeNull();
    const row = await orderRow(collected);
    expect(row.status).toBe('COLLECTED');
    expect(row.settled_at).not.toBeNull();
    expect(await moneyFor(collected)).toEqual({ payments: 0, refunds: 0, ledger: 0 });
  });

  it('leaves another store on its provider when the flag names other stores', async () => {
    await flag(true, [randomUUID()]);
    const res = await checkout(customer1, body());
    expect(res.status).toBe(201);
    expect(res.body.payment).not.toBeNull();
    expect(res.body.order.status).toBe('PENDING_PAYMENT');
  });

  it('is ignored on production: no provider there is still 409, before any stock is held', async () => {
    await setStock(5);
    await flag(true);
    env.APP_ENV = 'production';
    env.PAYMENT_PROVIDER = 'none';
    expectError(await checkout(customer1, body()), 409, 'PAYMENTS_NOT_ENABLED');
    expect(await stock()).toBe(5);
  });
});

describe('POST /api/checkout/quote says whether the order is paid at the counter', () => {
  it('payAtCounter follows the flag, and never on production', async () => {
    expect((await quote(customer1)).body.quote.payAtCounter).toBe(false);
    await flag(true);
    expect((await quote(customer1)).body.quote.payAtCounter).toBe(true);
    env.APP_ENV = 'production';
    expect((await quote(customer1)).body.quote.payAtCounter).toBe(false);
  });
});
