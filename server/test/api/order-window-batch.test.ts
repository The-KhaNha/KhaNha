// P7-B PR 13: after a pre-order's cutoff. The two sweeps on an injected clock, each run twice (close_order_window_runs
// tells the store once, a skipped or empty run closes quietly; remind_order_window_pickups once per order), the board's
// lane and prep list, and the batch move (with a single move racing it, a repeat, before the cutoff, another store's
// run). Destructive (local only): it places and moves orders.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError } from '../setup/helpers';
import { payAtRpc } from '../setup/payments';
import { auth, menuItem, moveStatus, staff, storeId, useOrdersFixture } from '../setup/orders';
import {
  MINUTE,
  at,
  checkoutRpc,
  line,
  preorder,
  resetPreorders,
  setFlag,
} from '../setup/preorders';

useOrdersFixture();

beforeAll(() => setFlag(true));
afterEach(async () => {
  await resetPreorders();
  await setFlag(true);
});
afterAll(() => setFlag(true));

const runsPath = () => `/api/stores/${storeId}/order-window-runs`;
const runPath = (runId: string, rest: string) =>
  `/api/stores/${storeId}/order-window-runs/${runId}/${rest}`;

/** A paid pre-order in the run, placed at `now` (before its cutoff). */
async function paidPreorder(
  runId: string,
  lines = [line('Cold Coffee')],
  options: { now?: Date; modifiersOn?: boolean } = {},
) {
  const { data, error } = await checkoutRpc(lines, { runId, ...options });
  expect(error).toBeNull();
  expect(await payAtRpc(data as string)).toBe('PLACED');
  return data as string;
}

/** A run whose cutoff passed a minute ago, with `count` paid orders placed before it. */
async function closedRun(count: number) {
  const made = await preorder({
    items: [{ name: 'Cold Coffee' }],
    opensAt: at(-60 * MINUTE),
    cutoffAt: at(-MINUTE),
  });
  const orderIds: string[] = [];
  for (let i = 0; i < count; i += 1)
    orderIds.push(await paidPreorder(made.runId, undefined, { now: at(-5 * MINUTE) }));
  return { ...made, orderIds };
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

async function runRow(runId: string) {
  const { data } = await supabaseAdmin
    .from('order_window_runs')
    .select('closed_at, reminded_at')
    .eq('id', runId)
    .single()
    .throwOnError();
  return data;
}

const sweep = (fn: 'close_order_window_runs' | 'remind_order_window_pickups', now: Date) =>
  supabaseAdmin.rpc(fn, { p_now: now.toISOString() }).throwOnError();

describe('close_order_window_runs', () => {
  it('closes a run at its cutoff and tells the store once, run twice', async () => {
    const { runId, cutoffAt } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await paidPreorder(runId, [line('Cold Coffee', 2)]);
    await paidPreorder(runId);

    await sweep('close_order_window_runs', new Date(cutoffAt.getTime() - 1000));
    expect((await runRow(runId)).closed_at).toBeNull();

    const after = new Date(cutoffAt.getTime() + 1000);
    await sweep('close_order_window_runs', after);
    await sweep('close_order_window_runs', after);
    expect(new Date((await runRow(runId)).closed_at ?? '').getTime()).toBe(after.getTime());
    const closed = await events('order_window.closed', [runId]);
    expect(closed).toHaveLength(1);
    expect(closed[0]?.payload).toMatchObject({ orders: 2 });
    // The close it reports, so the worker can drop it once the run has closed again (preorder_cancel).
    expect(Date.parse((closed[0]?.payload as { closedAt: string }).closedAt)).toBe(after.getTime());
  });

  it('waits to close while a checkout started before the cutoff is still paying, and counts it', async () => {
    const { runId, cutoffAt } = await preorder({
      items: [{ name: 'Cold Coffee' }],
      cutoffAt: at(2 * MINUTE),
    });
    await paidPreorder(runId);
    const { data: paying, error } = await checkoutRpc([line('Cold Coffee')], { runId });
    expect(error).toBeNull();

    // Its hold (ten minutes) outlives the cutoff: the café's count must not be sent without it.
    await sweep('close_order_window_runs', new Date(cutoffAt.getTime() + 1000));
    expect((await runRow(runId)).closed_at).toBeNull();

    expect(await payAtRpc(paying as string)).toBe('PLACED');
    await sweep('close_order_window_runs', new Date(cutoffAt.getTime() + 2000));
    expect((await runRow(runId)).closed_at).not.toBeNull();
    const closed = await events('order_window.closed', [runId]);
    expect(closed).toHaveLength(1);
    expect(closed[0]?.payload).toMatchObject({ orders: 2 });
  });

  it('closes once a payment still open at the cutoff has been abandoned', async () => {
    const { runId } = await preorder({
      items: [{ name: 'Cold Coffee' }],
      cutoffAt: at(2 * MINUTE),
    });
    const { error } = await checkoutRpc([line('Cold Coffee')], { runId });
    expect(error).toBeNull();

    // Past its hold but not yet abandoned, it could still be paid as it stands: the count must wait.
    await sweep('close_order_window_runs', at(11 * MINUTE));
    expect((await runRow(runId)).closed_at).toBeNull();

    await supabaseAdmin
      .rpc('expire_holds', { p_now: at(11 * MINUTE).toISOString(), p_limit: 1000 })
      .throwOnError();
    await sweep('close_order_window_runs', at(11 * MINUTE));
    expect((await runRow(runId)).closed_at).not.toBeNull();
  });

  it('closes a skipped run, and one nobody ordered from, with no notice', async () => {
    const skipped = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await paidPreorder(skipped.runId);
    await supabaseAdmin
      .from('order_window_runs')
      .update({ skipped: true })
      .eq('id', skipped.runId)
      .throwOnError();
    const empty = await preorder({ items: [{ name: 'Espresso' }] });

    await sweep('close_order_window_runs', new Date(empty.cutoffAt.getTime() + 1000));
    expect((await runRow(skipped.runId)).closed_at).not.toBeNull();
    expect((await runRow(empty.runId)).closed_at).not.toBeNull();
    expect(await events('order_window.closed', [skipped.runId, empty.runId])).toHaveLength(0);
  });
});

describe('remind_order_window_pickups', () => {
  it('reminds each order still to collect once, from pickup_reminder_minutes before the pickup', async () => {
    const { runId, run } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const kept = [await paidPreorder(runId), await paidPreorder(runId)];
    const cancelled = await paidPreorder(runId);
    await supabaseAdmin
      .from('orders')
      .update({ status: 'CANCELLED' })
      .eq('id', cancelled)
      .throwOnError();
    const { data: settings } = await supabaseAdmin
      .from('site_settings')
      .select('pickup_reminder_minutes')
      .single()
      .throwOnError();
    const due = new Date(
      new Date(run.pickup_from).getTime() - settings.pickup_reminder_minutes * MINUTE,
    );

    await sweep('remind_order_window_pickups', new Date(due.getTime() - 1000));
    expect((await runRow(runId)).reminded_at).toBeNull();
    await sweep('remind_order_window_pickups', due);
    await sweep('remind_order_window_pickups', due);
    const reminded = await events('order.pickup_soon', [...kept, cancelled]);
    expect(reminded.map((e) => e.aggregate_id).sort()).toEqual([...kept].sort());
  });
});

describe('a run the sweeps have passed', () => {
  // A moved run is swept again even while it holds orders: its customers hear the new time again (preorder_cancel).
  it('is swept again when moved, whether or not it holds orders', async () => {
    const times = { cutoffAt: at(10 * MINUTE), pickupFrom: at(20 * MINUTE) };
    const empty = await preorder({ items: [{ name: 'Espresso' }], ...times });
    const held = await preorder({ items: [{ name: 'Cold Coffee' }], ...times });
    await paidPreorder(held.runId);
    const swept = at(15 * MINUTE);
    await sweep('close_order_window_runs', swept);
    await sweep('remind_order_window_pickups', swept);

    await supabaseAdmin
      .from('order_window_runs')
      .update({
        cutoff_at: at(60 * MINUTE).toISOString(),
        pickup_from: at(120 * MINUTE).toISOString(),
        pickup_until: at(180 * MINUTE).toISOString(),
      })
      .in('id', [empty.runId, held.runId])
      .throwOnError();
    expect(await runRow(empty.runId)).toEqual({ closed_at: null, reminded_at: null });
    expect(await runRow(held.runId)).toEqual({ closed_at: null, reminded_at: null });
  });

  it('reminds a pre-order paid after the reminder sweep of its run', async () => {
    const { runId } = await preorder({
      items: [{ name: 'Cold Coffee' }],
      cutoffAt: at(10 * MINUTE),
      pickupFrom: at(20 * MINUTE),
    });
    await sweep('remind_order_window_pickups', new Date());
    const orderId = await paidPreorder(runId);
    expect(await events('order.pickup_soon', [orderId])).toHaveLength(1);
  });
});

describe('the Pre-orders lane and the prep list', () => {
  it('lists the open run with its counts, and nothing while order_windows is off', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await paidPreorder(runId);
    const res = await api().get(runsPath()).set(auth(staff.token));
    expect(res.status).toBe(200);
    const run = (res.body as { runs: { id: string }[] }).runs.find((r) => r.id === runId);
    expect(run).toMatchObject({
      closed: false,
      orders: { total: 1, placed: 1, preparing: 0, ready: 0 },
    });

    await setFlag(false);
    expect((await api().get(runsPath()).set(auth(staff.token))).body).toEqual({ runs: [] });
  });

  it('sums each item and option over the paid orders, with the notes', async () => {
    const item = menuItem('Cappuccino');
    const { data: group } = await supabaseAdmin
      .from('modifier_groups')
      .insert({ store_id: storeId, name: 'Extras', min_select: 0, max_select: 1 })
      .select('id')
      .single()
      .throwOnError();
    const { data: options } = await supabaseAdmin
      .from('modifier_options')
      .insert([
        { group_id: group.id, name: 'Extra shot', price_delta_paise: 2000, is_default: false },
      ])
      .select('id')
      .throwOnError();
    await supabaseAdmin
      .from('menu_item_modifier_groups')
      .insert({ menu_item_id: item.id, group_id: group.id })
      .throwOnError();
    try {
      const { runId } = await preorder({
        items: [{ name: 'Cappuccino' }, { name: 'Cold Coffee' }],
        allowModifiers: true,
        allowNotes: true,
      });
      const shot = (quantity: number) =>
        line('Cappuccino', quantity, {
          modifier_option_ids: [options[0]?.id],
          unit_price_paise: (item.price + 20) * 100,
        });
      const first = await paidPreorder(
        runId,
        [shot(3), line('Cold Coffee', 1, { note: 'less ice' })],
        { modifiersOn: true },
      );
      const second = await paidPreorder(
        runId,
        [
          shot(2),
          line('Cappuccino', 4),
          line('Cold Coffee', 2, { note: ' less ice ' }),
          line('Cold Coffee', 4, { note: 'Less ice' }),
        ],
        { modifiersOn: true },
      );
      const tokenOf = async (id: string) =>
        (
          await supabaseAdmin
            .from('orders')
            .select('pickup_token')
            .eq('id', id)
            .single()
            .throwOnError()
        ).data.pickup_token ?? '';
      const [a, b] = [await tokenOf(first), await tokenOf(second)];
      // Neither unpaid nor cancelled orders are cooked.
      await checkoutRpc([line('Cappuccino', 9)], { runId });
      const cancelled = await paidPreorder(runId, [line('Cold Coffee', 7)]);
      await supabaseAdmin
        .from('orders')
        .update({ status: 'CANCELLED' })
        .eq('id', cancelled)
        .throwOnError();

      const res = await api().get(runPath(runId, 'prep-list')).set(auth(staff.token));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        prepList: {
          runId,
          orders: 2,
          items: [
            {
              menuItemId: item.id,
              name: 'Cappuccino',
              quantity: 9,
              options: [{ group: 'Extras', name: 'Extra shot', quantity: 5 }],
              notes: [],
              noteGroups: [],
            },
            {
              menuItemId: menuItem('Cold Coffee').id,
              name: 'Cold Coffee',
              quantity: 7,
              options: [],
              notes: expect.arrayContaining(['less ice', 'Less ice']),
              // By the note as stored (trimmed), case as written, most units first; each order's token once.
              noteGroups: [
                { note: 'Less ice', quantity: 4, tokens: [b] },
                { note: 'less ice', quantity: 3, tokens: [a, b].sort() },
              ],
            },
          ],
        },
      });
    } finally {
      await supabaseAdmin.rpc('reset_demo_orders').throwOnError();
      await supabaseAdmin.from('modifier_groups').delete().eq('id', group.id).throwOnError();
      invalidate();
    }
  });
});

describe('the batch move', () => {
  it('gives a pre-order a place in the kitchen’s line from its cutoff, before the sweep closes the run', async () => {
    const open = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const waiting = await paidPreorder(open.runId);
    const closed = await closedRun(1);
    const res = await api()
      .get(`/api/stores/${storeId}/orders?status=PLACED`)
      .set(auth(staff.token));
    const prep = (id: string) =>
      (res.body.orders as { id: string; prep: unknown }[]).find((order) => order.id === id)?.prep;
    expect(prep(waiting)).toBeNull();
    // The sweep has not run (closed_at is null): the cutoff alone puts it in the line, as the board reads it.
    expect((await runRow(closed.runId)).closed_at).toBeNull();
    expect(prep(closed.orderIds[0]!)).not.toBeNull();
  });

  it('refuses to start before the cutoff: orders may still arrive', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await paidPreorder(runId);
    const res = await api()
      .post(runPath(runId, 'transition'))
      .set(auth(staff.token))
      .send({ status: 'PREPARING' });
    expect(res.status).toBe(409);
    expect((res.body as { error: { code: string } }).error.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('refuses one pre-order started alone before the cutoff, and lets the store cancel it', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const orderId = await paidPreorder(runId);
    const early = await moveStatus(orderId, 'PREPARING');
    expectError(early, 409, 'INVALID_STATUS_TRANSITION');
    expect(early.body.error.message).toContain('cutoff');
    expect((await moveStatus(orderId, 'CANCELLED')).status).toBe(200);
  });

  it('moves every order once, racing a single move), and a repeat moves none', async () => {
    const { runId, orderIds } = await closedRun(3);
    const batch = () =>
      api().post(runPath(runId, 'transition')).set(auth(staff.token)).send({ status: 'PREPARING' });
    const [moved, single] = await Promise.all([
      batch(),
      moveStatus(orderIds[0] ?? '', 'PREPARING'),
    ]);
    expect(moved.status).toBe(200);
    expect(single.status).toBe(200);
    const started = await events('order.preparing', orderIds);
    expect(started.map((e) => e.aggregate_id).sort()).toEqual([...orderIds].sort());
    expect((moved.body as { moved: number }).moved).toBeGreaterThanOrEqual(2);

    const again = await batch();
    expect(again.body).toEqual({ moved: 0 });
    expect(await events('order.preparing', orderIds)).toHaveLength(3);

    // Ready only from PREPARING: one order.ready per order.
    const ready = await api()
      .post(runPath(runId, 'transition'))
      .set(auth(staff.token))
      .send({ status: 'READY' });
    expect(ready.body).toEqual({ moved: 3 });
    expect(await events('order.ready', orderIds)).toHaveLength(3);
  });

  it('keeps a pre-order made ready early collectable until its pickup window ends', async () => {
    // Ready an hour before the pickup starts: the counter's usual window from now would expire it unseen.
    const { orderIds } = await closedRun(1);
    const orderId = orderIds[0] ?? '';
    expect((await moveStatus(orderId, 'PREPARING')).status).toBe(200);
    expect((await moveStatus(orderId, 'READY')).status).toBe(200);
    const { data } = await supabaseAdmin
      .from('orders')
      .select('pickup_deadline, pickup_until')
      .eq('id', orderId)
      .single()
      .throwOnError();
    expect(Date.parse(data.pickup_deadline ?? '')).toBeGreaterThanOrEqual(
      Date.parse(data.pickup_until ?? ''),
    );
  });

  it('answers 404 for another store’s run and a malformed id, and 400 for any other status', async () => {
    const { data: other } = await supabaseAdmin
      .from('stores')
      .select('id')
      .neq('id', storeId)
      .limit(1)
      .single()
      .throwOnError();
    const { data: window } = await supabaseAdmin
      .from('order_windows')
      .insert({
        store_id: other.id,
        name: 'Elsewhere',
        once_on: '2020-01-01',
        cutoff_at: '17:00',
        pickup_from: '19:30',
        pickup_until: '20:30',
      })
      .select('id')
      .single()
      .throwOnError();
    try {
      const { data: run } = await supabaseAdmin
        .from('order_window_runs')
        .insert({
          window_id: window.id,
          store_id: other.id,
          occurrence_on: '2020-01-01',
          pickup_on: '2020-01-01',
          opens_at: at(-60 * MINUTE).toISOString(),
          cutoff_at: at(-MINUTE).toISOString(),
          pickup_from: at(60 * MINUTE).toISOString(),
          pickup_until: at(120 * MINUTE).toISOString(),
        })
        .select('id')
        .single()
        .throwOnError();
      for (const id of [run.id, 'not-a-uuid']) {
        expectError(
          await api().get(runPath(id, 'prep-list')).set(auth(staff.token)),
          404,
          'NOT_FOUND',
        );
        const move = await api()
          .post(runPath(id, 'transition'))
          .set(auth(staff.token))
          .send({ status: 'READY' });
        expectError(move, 404, 'NOT_FOUND');
      }
      const lane = await api().get(runsPath()).set(auth(staff.token));
      expect((lane.body as { runs: { id: string }[] }).runs.map((r) => r.id)).not.toContain(run.id);
      const collected = await api()
        .post(runPath(run.id, 'transition'))
        .set(auth(staff.token))
        .send({ status: 'COLLECTED' });
      expect(collected.status).toBe(400);
    } finally {
      await supabaseAdmin.from('order_windows').delete().eq('id', window.id).throwOnError();
    }
  });
});
