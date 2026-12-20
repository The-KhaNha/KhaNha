// P5 PR 10: POST /api/webhooks/:provider and the q_payments handler for it. A delivery is verified on its raw body,
// kept once, and acted on by the worker, which asks the provider again instead of trusting the event. Destructive
// (local only): it places and confirms orders.
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_SIGNATURE_HEADER, signFakeWebhook } from '../../src/integrations/payments/fake';
import { paymentsHandler } from '../../src/jobs/payments';
import { env } from '../../src/utils/env';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError } from '../setup/helpers';
import { auth, customer1, menuItem, storeId, useOrdersFixture } from '../setup/orders';

useOrdersFixture();

const log = pino({ level: 'silent' });

async function checkedOut() {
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
  expect(res.status).toBe(201);
  const orderId = res.body.order.id as string;
  const { data } = await supabaseAdmin
    .from('payments')
    .select('gateway_order_id')
    .eq('order_id', orderId)
    .single()
    .throwOnError();
  return { orderId, gatewayOrderId: data.gateway_order_id };
}

const paymentEvent = (gatewayOrderId: string, status: string, eventId = randomUUID()) => ({
  kind: 'payment',
  eventId,
  gatewayOrderId,
  status,
});

/** One delivery as the fake signs it; `tamper` changes the body after signing. */
function deliver(event: object, tamper?: (body: string) => string) {
  const body = JSON.stringify(event);
  return api()
    .post('/api/webhooks/fake')
    .set('Content-Type', 'application/json')
    .set(FAKE_SIGNATURE_HEADER, signFakeWebhook(body))
    .send(tamper ? tamper(body) : body);
}

async function inbox(gatewayOrderId: string) {
  const { data } = await supabaseAdmin
    .from('payment_events')
    .select('id, provider_event_id, kind, payload, processed_at, outcome')
    .eq('gateway_order_id', gatewayOrderId)
    .order('received_at')
    .throwOnError();
  return data;
}

/** The q_payments handler on payment.webhook_received for one kept event, as the worker delivers it. */
const handle = (paymentEventId: string) =>
  paymentsHandler.handle(
    {
      msgId: 1,
      attempt: 1,
      enqueuedAt: new Date().toISOString(),
      event: {
        eventId: randomUUID(),
        type: 'payment.webhook_received',
        aggregateId: paymentEventId,
        storeId: null,
        payload: {},
        actor: null,
        requestId: null,
        occurredAt: new Date().toISOString(),
      },
    },
    { log, signal: new AbortController().signal },
  );

async function orderStatus(orderId: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('status, payment:payments (state)')
    .eq('id', orderId)
    .single()
    .throwOnError();
  return { status: data.status, payment: data.payment?.state };
}

const setFake = (orderId: string, status: string) =>
  supabaseAdmin
    .from('fake_gateway_orders')
    .update({ status })
    .eq('order_id', orderId)
    .throwOnError();

afterEach(() => vi.restoreAllMocks());

describe('POST /api/webhooks/:provider', () => {
  it('keeps a valid delivery once, queues it, and answers 200 with no token and no client version', async () => {
    const { gatewayOrderId } = await checkedOut();
    const event = paymentEvent(gatewayOrderId, 'PAID');
    const first = await deliver(event);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ received: true });
    // A provider's retry of the same delivery: answered, not kept again.
    expect((await deliver(event)).status).toBe(200);
    const kept = await inbox(gatewayOrderId);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({
      provider_event_id: event.eventId,
      kind: 'payment',
      processed_at: null,
    });
    const { data: queued } = await supabaseAdmin
      .from('domain_events')
      .select('id')
      .eq('type', 'payment.webhook_received')
      .eq('aggregate_id', kept[0]?.id ?? '')
      .throwOnError();
    expect(queued).toHaveLength(1);
  });

  it('refuses a bad signature and a body changed after signing, keeping nothing', async () => {
    const { gatewayOrderId } = await checkedOut();
    const unsigned = await api()
      .post('/api/webhooks/fake')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(paymentEvent(gatewayOrderId, 'PAID')));
    expect(unsigned.status).toBe(400);
    const tampered = await deliver(paymentEvent(gatewayOrderId, 'FAILED'), (body) =>
      body.replace('FAILED', 'PAID'),
    );
    expect(tampered.status).toBe(400);
    expect(await inbox(gatewayOrderId)).toEqual([]);
  });

  it('refuses a body over 256 KB with 413 before reading it as an event', async () => {
    const big = { ...paymentEvent(randomUUID(), 'PAID'), padding: 'x'.repeat(300 * 1024) };
    const res = await deliver(big);
    expect(res.status).toBe(413);
  });

  it('is 404 for a provider with no adapter, and for the fake where it is not the provider', async () => {
    // The route's own 404, not the catch-all's: the route is there, the provider is not.
    const routeNotFound = (res: Awaited<ReturnType<typeof deliver>>) => {
      expectError(res, 404, 'NOT_FOUND');
      expect(res.body.error.message).not.toMatch(/No route matches/);
    };
    routeNotFound(await api().post('/api/webhooks/nobody').send({}));
    const provider = env.PAYMENT_PROVIDER;
    env.PAYMENT_PROVIDER = 'none';
    try {
      routeNotFound(await deliver(paymentEvent(randomUUID(), 'PAID')));
    } finally {
      env.PAYMENT_PROVIDER = provider;
    }
  });
});

describe('the q_payments handler', () => {
  it('confirms the order from what the provider says, and a second run does nothing', async () => {
    const { orderId, gatewayOrderId } = await checkedOut();
    await setFake(orderId, 'PAID');
    await deliver(paymentEvent(gatewayOrderId, 'PAID'));
    const [kept] = await inbox(gatewayOrderId);
    await handle(kept?.id ?? '');
    await handle(kept?.id ?? '');
    expect(await orderStatus(orderId)).toEqual({ status: 'PLACED', payment: 'PAID' });
    expect((await inbox(gatewayOrderId))[0]).toMatchObject({ outcome: 'CONFIRMED' });
    expect(((await inbox(gatewayOrderId))[0]?.processed_at ?? null) !== null).toBe(true);
  });

  it('never trusts the event: a PAID webhook the provider does not confirm places nothing', async () => {
    const { orderId, gatewayOrderId } = await checkedOut();
    await deliver(paymentEvent(gatewayOrderId, 'PAID'));
    const [kept] = await inbox(gatewayOrderId);
    await handle(kept?.id ?? '');
    expect(await orderStatus(orderId)).toEqual({ status: 'PENDING_PAYMENT', payment: 'CREATED' });
    expect((await inbox(gatewayOrderId))[0]).toMatchObject({ outcome: 'PENDING' });
  });

  it('out of order: a FAILED delivery after the order was paid changes nothing', async () => {
    const { orderId, gatewayOrderId } = await checkedOut();
    await setFake(orderId, 'PAID');
    await deliver(paymentEvent(gatewayOrderId, 'PAID'));
    await handle((await inbox(gatewayOrderId))[0]?.id ?? '');
    // The provider's state is the truth, not the event: still PAID there.
    await deliver(paymentEvent(gatewayOrderId, 'FAILED'));
    const late = (await inbox(gatewayOrderId))[1];
    await handle(late?.id ?? '');
    expect(await orderStatus(orderId)).toEqual({ status: 'PLACED', payment: 'PAID' });
  });

  it('records an event for a payment it does not know and drops it', async () => {
    const unknown = randomUUID();
    await deliver(paymentEvent(unknown, 'PAID'));
    const [kept] = await inbox(unknown);
    await handle(kept?.id ?? '');
    expect((await inbox(unknown))[0]).toMatchObject({ outcome: 'UNKNOWN_ORDER' });
  });
});
