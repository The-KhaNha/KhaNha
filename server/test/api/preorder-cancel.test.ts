// P7-B PR 14b: cancelling a pre-order. The customer cancels free until the run's cutoff (or the pickup a move gave it),
// whatever the store's policy or the cancellation_by_customer flag, and not after, decided by cancel_order on the
// database clock; skipping a run cancels its orders as the store, once, and is refused once one is ready; moving one
// moves its orders and opens cancelling until the new pickup; a payment landing on a skipped run is refunded; a close
// notice a move made stale is dropped. Destructive (local only): it places, pays and cancels orders.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { notifyRunEvent } from '../../src/services/notification.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  deleteTestUser,
  expectError,
  settle,
  waitForLock,
  type TestUser,
} from '../setup/helpers';
import { useFlag } from '../setup/flags';
import { payAtRpc } from '../setup/payments';
import { auth, customer1, menuItem, moveStatus, storeId, useOrdersFixture } from '../setup/orders';
import {
  MINUTE,
  abandonedAfterPaying,
  at,
  checkoutRpc,
  line,
  preorder,
  resetPreorders,
  setFlag,
} from '../setup/preorders';

useOrdersFixture();
const run = promisify(execFile);
// The store's policy gate is off: a pre-order's own rule does not wait for it.
useFlag('cancellation_by_customer', false);

let manager: TestUser;
let flagAfterMigration: boolean | undefined;

beforeAll(async () => {
  const { data } = await supabaseAdmin
    .from('feature_flags')
    .select('enabled')
    .eq('key', 'order_windows')
    .single()
    .throwOnError();
  flagAfterMigration = data.enabled;
  await setFlag(true);
  manager = await createStoreMember(storeId, 'MANAGER');
});
afterEach(async () => {
  // Every refund, fee and late payment above leaves the ledger balanced (P5's proof), checked before the reset.
  const { data } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
  expect(data).toEqual([]);
  await resetPreorders();
});
afterAll(() => deleteTestUser(manager));

const cancel = (id: string) => api().post(`/api/orders/${id}/cancel`).set(auth(customer1.token));
const detail = async (id: string) =>
  (await api().get(`/api/orders/${id}`).set(auth(customer1.token))).body.order;
const changeRun = (windowId: string, runId: string, body: object) =>
  api()
    .patch(`/api/stores/${storeId}/order-windows/${windowId}/runs/${runId}`)
    .set(auth(manager.token))
    .send(body);

async function paidPreorder(runId: string, now?: Date) {
  const { data, error } = await checkoutRpc([line('Cold Coffee')], { runId, now });
  expect(error).toBeNull();
  expect(await payAtRpc(data as string)).toBe('PLACED');
  return data as string;
}

async function order(id: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select(
      'status, total_paise, pickup_from, pickup_until, sla_deadline, business_date, pickup_token',
    )
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}

async function refunds(id: string) {
  const { data } = await supabaseAdmin
    .from('refunds')
    .select('amount_paise, reason')
    .eq('order_id', id)
    .throwOnError();
  return data;
}

async function runRow(id: string) {
  const { data } = await supabaseAdmin
    .from('order_window_runs')
    .select('cutoff_at, pickup_from, cancel_until, closed_at, reminded_at')
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}

async function events(type: string, aggregateIds: string[]) {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('aggregate_id, payload')
    .eq('type', type)
    .in('aggregate_id', aggregateIds)
    .throwOnError();
  return data;
}

const setRun = (runId: string, update: { cutoff_at?: string; closed_at?: string }) =>
  supabaseAdmin.from('order_window_runs').update(update).eq('id', runId).throwOnError();

/** A day `days` ahead in the store's timezone, as a pickupOn. */
async function storeDay(days: number) {
  const { data } = await supabaseAdmin
    .from('stores')
    .select('timezone')
    .eq('id', storeId)
    .single()
    .throwOnError();
  return new Intl.DateTimeFormat('en-CA', { timeZone: data.timezone }).format(
    new Date(Date.now() + days * 24 * 60 * MINUTE),
  );
}

it('turns order_windows on with the migration', () => {
  expect(flagAfterMigration).toBe(true);
});

describe('the customer cancels a pre-order', () => {
  it('before the cutoff gets everything back, whatever the store policy says', async () => {
    const { runId, cutoffAt } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const id = await paidPreorder(runId);
    // A STRICT store's terms, as the snapshot carries them: never read for a pre-order.
    await supabaseAdmin
      .from('orders')
      .update({
        policy_snapshot: {
          version: 1,
          template: 'STRICT',
          rules: [{ stage: 'PLACED', customerMayCancel: false, refundPercent: 0 }],
          summary: 'No cancellations.',
        },
      })
      .eq('id', id)
      .throwOnError();
    const { total_paise } = await order(id);

    const shown = (await detail(id)).cancel;
    expect(shown).toMatchObject({ refundPercent: 100, refundPaise: total_paise });
    expect(Date.parse(shown.until)).toBe(cutoffAt.getTime());

    const res = await cancel(id);
    expect(res.status).toBe(200);
    expect((await order(id)).status).toBe('CANCELLED');
    expect(await refunds(id)).toEqual([
      { amount_paise: total_paise, reason: 'CUSTOMER_CANCELLED' },
    ]);
  });

  it('is refused from the cutoff on, by the API and by cancel_order itself', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const id = await paidPreorder(runId);
    await setRun(runId, { cutoff_at: new Date(Date.now() - 1000).toISOString() });

    expect((await detail(id)).cancel).toBeNull();
    expectError(await cancel(id), 409, 'NOT_CANCELLABLE');
    // Straight at the function, with a percentage the API never judged: the cutoff binds there too.
    const { error } = await supabaseAdmin.rpc('cancel_order', {
      p_order_id: id,
      p_expected_status: 'PLACED',
      p_by: 'CUSTOMER',
      p_refund_percent: 100,
    });
    expect(error?.message).toBe('NOT_CANCELLABLE');
    expect((await order(id)).status).toBe('PLACED');
    expect(await refunds(id)).toEqual([]);
  });

  it('one second before the cutoff still goes through cancel_order', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const id = await paidPreorder(runId);
    await setRun(runId, { cutoff_at: new Date(Date.now() + 1500).toISOString() });
    const { error } = await supabaseAdmin.rpc('cancel_order', {
      p_order_id: id,
      p_expected_status: 'PLACED',
      p_by: 'CUSTOMER',
      p_refund_percent: 0,
    });
    expect(error).toBeNull();
    // 100% whatever the percentage passed: a pre-order is cancelled only while it is free.
    expect(await refunds(id)).toEqual([
      { amount_paise: (await order(id)).total_paise, reason: 'CUSTOMER_CANCELLED' },
    ]);
  });

  it('after the cutoff still may, in full, when the café broke its promise', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const id = await paidPreorder(runId);
    await setRun(runId, { cutoff_at: new Date(Date.now() - 1000).toISOString() });
    await supabaseAdmin
      .from('orders')
      .update({ sla_breached_at: new Date().toISOString() })
      .eq('id', id)
      .throwOnError();
    expect((await cancel(id)).status).toBe(200);
    expect((await refunds(id))[0]).toMatchObject({ reason: 'SLA_BREACH' });
  });

  it('waiting on the run past its cutoff, is refused on the clock it finally reads', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const id = await paidPreorder(runId);
    await setRun(runId, { cutoff_at: new Date(Date.now() + 2000).toISOString() });
    // A close sweep (or any writer) holds the run past its cutoff; the cancel, judged before it, waits for it.
    const holding = run('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `do $$ begin
         perform 1 from public.order_window_runs where id = '${runId}' for update;
         perform pg_advisory_xact_lock(7781);
         perform pg_sleep(4);
       end $$`,
    ]);
    try {
      waitForLock(7781, 'the run lock');
      // Its transaction began before the cutoff: only the clock read after the lock knows the cutoff has passed.
      const res = await cancel(id);
      await holding;
      expectError(res, 409, 'NOT_CANCELLABLE');
      expect((await order(id)).status).toBe('PLACED');
      expect(await refunds(id)).toEqual([]);
    } finally {
      await settle(holding);
    }
  }, 40_000);
});

describe('a late payment', () => {
  it('waiting on the run past its cutoff, is refunded on the clock it finally reads', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    // Its hold was let go: an abandoned pre-order takes a place again only before the cutoff.
    const { orderId: paying, pay } = await abandonedAfterPaying(runId, 1);
    await setRun(runId, { cutoff_at: new Date(Date.now() + 2000).toISOString() });
    const holding = run('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `do $$ begin
         perform 1 from public.order_window_runs where id = '${runId}' for update;
         perform pg_advisory_xact_lock(7782);
         perform pg_sleep(4);
       end $$`,
    ]);
    try {
      waitForLock(7782, 'the run lock');
      const status = await pay();
      await holding;
      expect(status).toBe('REJECTED');
      expect((await refunds(paying))[0]).toMatchObject({ reason: 'LATE_PAYMENT' });
    } finally {
      await settle(holding);
    }
  }, 40_000);
});

describe('a checkout for a run', () => {
  it('waiting on the run past its cutoff, is refused on the clock it finally reads', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    // Room for pnpm to start and the lock to be seen before the cutoff; the holder keeps the run well past it.
    const cutoff = Date.now() + 5000;
    await setRun(runId, { cutoff_at: new Date(cutoff).toISOString() });
    // The close sweep (or another checkout) holds the run past its cutoff; this checkout, begun before it, queues.
    const holding = run('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `do $$ begin
         perform 1 from public.order_window_runs where id = '${runId}' for update;
         perform pg_advisory_xact_lock(7783);
         perform pg_sleep(8);
       end $$`,
    ]);
    try {
      waitForLock(7783, 'the run lock');
      // The checkout's transaction must begin before the cutoff, or the old check refuses it too and this proves nothing.
      expect(
        Date.now(),
        'the checkout began after the cutoff: a slow start, run again',
      ).toBeLessThan(cutoff - 1000);
      const { data, error } = await checkoutRpc([line('Cold Coffee')], { runId });
      await holding;
      expect(data).toBeNull();
      expect(error?.message).toBe('ORDER_WINDOW_CLOSED');
    } finally {
      await settle(holding);
    }
  }, 40_000);
});

describe('skipping a run', () => {
  it('waits for an order staff are marking ready, and is then refused, not half-done', async () => {
    const { windowId, runId } = await preorder({
      items: [{ name: 'Cold Coffee' }],
      opensAt: at(-60 * MINUTE),
      cutoffAt: at(-MINUTE),
    });
    const readying = await paidPreorder(runId, at(-5 * MINUTE));
    const placed = await paidPreorder(runId, at(-5 * MINUTE));
    expect((await moveStatus(readying, 'PREPARING')).status).toBe(200);
    // Staff mark it ready in a transaction still open when the skip starts: the run's lock does not stop them.
    const holding = run('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `do $$ begin
         perform 1 from public.orders where id = '${readying}' for update;
         perform pg_advisory_xact_lock(7784);
         perform pg_sleep(3);
         perform public.update_order_status('${readying}', 'READY', array['PREPARING']::public.order_status[],
                                            '{"type":"SYSTEM"}'::jsonb, null);
       end $$`,
    ]);
    try {
      waitForLock(7784, 'the order lock');
      const res = await changeRun(windowId, runId, { skipped: true });
      await holding;
      expectError(res, 400, 'VALIDATION_ERROR');
      expect((await order(readying)).status).toBe('READY');
      expect((await order(placed)).status).toBe('PLACED');
      expect(await refunds(placed)).toEqual([]);
    } finally {
      await settle(holding);
    }
  }, 40_000);

  it('cancels each of its orders as the store, in full, once; a repeat refunds nothing', async () => {
    const { windowId, runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const ids = [await paidPreorder(runId), await paidPreorder(runId)];

    expect((await changeRun(windowId, runId, { skipped: true })).status).toBe(200);
    for (const id of ids) {
      expect((await order(id)).status).toBe('CANCELLED');
      expect(await refunds(id)).toEqual([
        { amount_paise: (await order(id)).total_paise, reason: 'STORE_CANCELLED' },
      ]);
    }
    expect(await events('order.cancelled', ids)).toHaveLength(2);

    await changeRun(windowId, runId, { skipped: false });
    await changeRun(windowId, runId, { skipped: true });
    for (const id of ids) expect(await refunds(id)).toHaveLength(1);
    expect(await events('order.cancelled', ids)).toHaveLength(2);
  });

  it('is refused once one of its orders is ready, and changes nothing', async () => {
    const { windowId, runId } = await preorder({
      items: [{ name: 'Cold Coffee' }],
      opensAt: at(-60 * MINUTE),
      cutoffAt: at(-MINUTE),
    });
    const ready = await paidPreorder(runId, at(-5 * MINUTE));
    const placed = await paidPreorder(runId, at(-5 * MINUTE));
    expect((await moveStatus(ready, 'PREPARING')).status).toBe(200);
    expect((await moveStatus(ready, 'READY')).status).toBe(200);

    expectError(await changeRun(windowId, runId, { skipped: true }), 400, 'VALIDATION_ERROR');
    expect((await order(placed)).status).toBe('PLACED');
    const { data } = await supabaseAdmin
      .from('order_window_runs')
      .select('skipped')
      .eq('id', runId)
      .single()
      .throwOnError();
    expect(data.skipped).toBe(false);
  });

  it('refunds a payment that lands after it, and gives its stock back', async () => {
    const { windowId, runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const { data: paying, error } = await checkoutRpc([line('Cold Coffee')], { runId });
    expect(error).toBeNull();
    const before = await stock();

    expect((await changeRun(windowId, runId, { skipped: true })).status).toBe(200);
    expect(await payAtRpc(paying as string)).toBe('REJECTED');
    expect((await refunds(paying as string))[0]).toMatchObject({ reason: 'LATE_PAYMENT' });
    if (before !== null) expect(await stock()).toBe(before + 1);
  });
});

async function stock() {
  const { data } = await supabaseAdmin
    .from('menu_items')
    .select('stock_quantity')
    .eq('id', menuItem('Cold Coffee').id)
    .single()
    .throwOnError();
  return data.stock_quantity;
}

describe('moving a run that has orders', () => {
  it('moves its orders with it, tells each customer, and opens cancelling until the new pickup', async () => {
    const { windowId, runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const id = await paidPreorder(runId);
    const was = await order(id);
    await setRun(runId, { closed_at: new Date().toISOString() });

    const res = await changeRun(windowId, runId, {
      pickupOn: await storeDay(2),
      cutoffDaysBefore: 0,
      cutoffAt: '10:00',
      pickupFrom: '12:00',
      pickupUntil: '13:00',
    });
    expect(res.status).toBe(200);

    const run = await runRow(runId);
    expect(run.cancel_until).not.toBeNull();
    expect(Date.parse(run.cancel_until ?? '')).toBe(Date.parse(run.pickup_from));
    expect(run.closed_at).toBeNull();
    expect(run.reminded_at).toBeNull();

    const now = await order(id);
    expect(Date.parse(now.pickup_from ?? '')).toBe(Date.parse(run.pickup_from));
    expect(Date.parse(now.sla_deadline ?? '')).toBe(Date.parse(now.pickup_until ?? ''));
    expect(now.business_date).not.toBe(was.business_date);
    expect(now.pickup_token).not.toBeNull();
    expect(await events('order.pickup_moved', [id])).toHaveLength(1);

    // Past the new cutoff, the move's free cancel still holds until the new pickup starts.
    await setRun(runId, { cutoff_at: new Date(Date.now() - 1000).toISOString() });
    expect((await detail(id)).cancel).toMatchObject({ refundPercent: 100 });
    expect((await cancel(id)).status).toBe(200);
  });

  it('a change of the cutoff alone is no move: no pickup notice, and no free cancel past the new cutoff', async () => {
    const { windowId, runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const times = {
      pickupOn: await storeDay(2),
      cutoffDaysBefore: 0,
      pickupFrom: '12:00',
      pickupUntil: '13:00',
    };
    // Set the run's times while it has no orders, so the next change differs in its cutoff only.
    expect((await changeRun(windowId, runId, { ...times, cutoffAt: '10:00' })).status).toBe(200);
    const id = await paidPreorder(runId);

    expect((await changeRun(windowId, runId, { ...times, cutoffAt: '09:00' })).status).toBe(200);
    expect((await runRow(runId)).cancel_until).toBeNull();
    expect(await events('order.pickup_moved', [id])).toHaveLength(0);

    await setRun(runId, { cutoff_at: new Date(Date.now() - 1000).toISOString() });
    expect((await detail(id)).cancel).toBeNull();
    expectError(await cancel(id), 409, 'NOT_CANCELLABLE');
  });

  it('opens cancelling until the new pickup for a checkout still paying when it moved', async () => {
    const { windowId, runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const { error } = await checkoutRpc([line('Cold Coffee')], { runId });
    expect(error).toBeNull();
    const res = await changeRun(windowId, runId, {
      pickupOn: await storeDay(2),
      cutoffDaysBefore: 0,
      cutoffAt: '10:00',
      pickupFrom: '12:00',
      pickupUntil: '13:00',
    });
    expect(res.status).toBe(200);
    const run = await runRow(runId);
    expect(Date.parse(run.cancel_until ?? '')).toBe(Date.parse(run.pickup_from));
  });

  it("drops a close notice a later move made stale, and sends the run's current one", async () => {
    const { runId, run } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const event = (pickupFrom: string) => ({
      eventId: crypto.randomUUID(),
      type: 'order_window.closed',
      aggregateType: 'order_window_run',
      aggregateId: runId,
      storeId,
      payload: { name: 'Ramen night', orders: 1, pickupFrom },
      actor: { type: 'SCHEDULER' },
      requestId: null,
      occurredAt: new Date().toISOString(),
    });
    expect(
      await notifyRunEvent(
        event(new Date(Date.parse(run.pickup_from) - 60 * MINUTE).toISOString()),
      ),
    ).toBe(0);
    // Same pickup but reopened (a move of the cutoff alone clears closed_at): not closed, so no "has closed".
    expect(await notifyRunEvent(event(run.pickup_from))).toBe(0);
    await supabaseAdmin
      .from('order_window_runs')
      .update({ closed_at: new Date().toISOString() })
      .eq('id', runId)
      .throwOnError();
    expect(await notifyRunEvent(event(run.pickup_from))).toBeGreaterThan(0);
  });

  it('drops the notice of an earlier close once the run has closed again', async () => {
    const { runId, run } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const second = new Date().toISOString();
    await supabaseAdmin
      .from('order_window_runs')
      .update({ closed_at: second })
      .eq('id', runId)
      .throwOnError();
    const closedAt = (at: string) => ({
      eventId: crypto.randomUUID(),
      type: 'order_window.closed',
      aggregateType: 'order_window_run',
      aggregateId: runId,
      storeId,
      payload: { name: 'Ramen night', orders: 1, pickupFrom: run.pickup_from, closedAt: at },
      actor: { type: 'SCHEDULER' },
      requestId: null,
      occurredAt: new Date().toISOString(),
    });
    expect(
      await notifyRunEvent(closedAt(new Date(Date.parse(second) - MINUTE).toISOString())),
    ).toBe(0);
    expect(await notifyRunEvent(closedAt(second))).toBeGreaterThan(0);
  });
});
