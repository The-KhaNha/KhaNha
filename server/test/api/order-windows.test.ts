// Local only: pre-orders (P7-B.5, P7-B PR 09). A manager's window yields dated runs in the store's timezone; an edit
// moves only the runs that have no orders and were not changed by hand; one run is skipped or moved alone; the daily job
// run twice adds nothing; a STAFF member and another store are refused. Every change leaves one event, a repeat none.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ORDER_WINDOW_LIMITS } from '../../src/schemas/limits';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  deleteTestUser,
  expectError,
  settle,
  testAuthMatrix,
  testStoreIsolation,
  type TestUser,
  waitForLock,
} from '../setup/helpers';
import {
  auth,
  customer1,
  items,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';

useOrdersFixture();
const run = promisify(execFile);

let manager: TestUser;
let itemId: string;

beforeAll(async () => {
  manager = await createStoreMember(storeId, 'MANAGER');
  // Not the item placeOrder buys: with pre-orders on, an item in a live pre-order sells only through it. Picked by
  // name, never by position (TODO 24: the first item was once that very item).
  itemId = Object.values(items).find((item) => item.name !== 'Cold Coffee')?.id ?? '';
});
afterEach(async () => {
  const { data } = await supabaseAdmin
    .from('order_windows')
    .select('id')
    .eq('store_id', storeId)
    .throwOnError();
  const ids = data.map((row) => row.id);
  // An order keeps its run, so the runs (and their windows) can only go once no order names them.
  await supabaseAdmin
    .from('orders')
    .update({ window_run_id: null, pickup_from: null, pickup_until: null })
    .not('window_run_id', 'is', null)
    .throwOnError();
  await supabaseAdmin.from('order_windows').delete().in('id', ids).throwOnError();
  await supabaseAdmin.from('domain_events').delete().in('aggregate_id', ids).throwOnError();
});
afterAll(() => deleteTestUser(manager));

/** "Every Friday, order Tuesday 09:00 to Friday 17:00, collect 19:30-20:30": the plan's ramen night. */
const ramen = (overrides: Record<string, unknown> = {}) => ({
  name: 'Friday ramen night',
  repeatWeekdays: [5],
  onceOn: null,
  opensDaysBefore: 3,
  opensAt: '09:00',
  cutoffDaysBefore: 0,
  cutoffAt: '17:00',
  pickupFrom: '19:30',
  pickupUntil: '20:30',
  maxOrders: null,
  allowModifiers: true,
  allowNotes: false,
  items: [{ menuItemId: itemId, maxQty: 40, fixedOptionIds: [] }],
  ...overrides,
});

const base = `/api/stores/`;
const create = (body: object = ramen(), user = manager, store = storeId) =>
  api().post(`${base}${store}/order-windows`).set(auth(user.token)).send(body);
const update = (id: string, body: object, user = manager) =>
  api().patch(`${base}${storeId}/order-windows/${id}`).set(auth(user.token)).send(body);
const changeRun = (id: string, runId: string, body: object, user = manager) =>
  api()
    .patch(`${base}${storeId}/order-windows/${id}/runs/${runId}`)
    .set(auth(user.token))
    .send(body);

/** Saves through the SQL function at a fixed clock, as the API would at `now`. */
async function saveAt(now: string, body: ReturnType<typeof ramen> = ramen()): Promise<string> {
  const { items: windowItems, ...window } = body;
  const { data } = await supabaseAdmin
    .rpc('save_order_window', {
      p_store_id: storeId,
      p_window_id: null as unknown as string,
      p_window: window,
      p_items: windowItems,
      p_now: now,
    })
    .throwOnError();
  return data;
}

async function runsOf(windowId: string) {
  const { data } = await supabaseAdmin
    .from('order_window_runs')
    .select('id, pickup_on, opens_at, cutoff_at, pickup_from, pickup_until, skipped, store_id')
    .eq('window_id', windowId)
    .order('pickup_on')
    .throwOnError();
  return data;
}

async function eventTypes(id: string): Promise<string[]> {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('type')
    .eq('aggregate_id', id)
    .order('occurred_at')
    .throwOnError();
  return data.map((event) => event.type);
}

const instant = (iso: string) => new Date(iso).toISOString();

describe('the runs of a window', () => {
  it("the ramen night yields four Fridays with the right instants in the store's timezone", async () => {
    // Thursday 17 December 2026, 11:30 IST.
    const id = await saveAt('2026-12-17T06:00:00Z');
    const runs = await runsOf(id);
    expect(runs.map((run) => run.pickup_on)).toEqual([
      '2026-12-18',
      '2026-12-25',
      '2027-01-01',
      '2027-01-08',
    ]);
    // Across the month and the year: Friday 1 January's orders open on Tuesday 29 December.
    expect(runs[2]).toMatchObject({ store_id: storeId, skipped: false });
    expect(instant(runs[2]?.opens_at ?? '')).toBe('2026-12-29T03:30:00.000Z');
    expect(instant(runs[2]?.cutoff_at ?? '')).toBe('2027-01-01T11:30:00.000Z');
    expect(instant(runs[2]?.pickup_from ?? '')).toBe('2027-01-01T14:00:00.000Z');
    expect(instant(runs[2]?.pickup_until ?? '')).toBe('2027-01-01T15:00:00.000Z');
  });

  it("counts the store's day, not UTC's: past 18:30 UTC on Thursday it is already Friday in India", async () => {
    // 20:00 UTC Thursday 31 December is 01:30 IST on Friday 1 January: that Friday's cutoff is still ahead.
    const id = await saveAt('2026-12-31T20:00:00Z');
    expect((await runsOf(id)).map((run) => run.pickup_on)[0]).toBe('2027-01-01');
  });

  it('makes no run whose cutoff has passed', async () => {
    // Friday 18 December, 17:30 IST: that evening's orders have closed.
    const id = await saveAt('2026-12-18T12:00:00Z');
    expect((await runsOf(id)).map((run) => run.pickup_on)[0]).toBe('2026-12-25');
  });

  it('the daily job run twice adds nothing the second time', async () => {
    const id = await saveAt('2026-12-17T06:00:00Z');
    const fill = (now: string) =>
      supabaseAdmin.rpc('fill_order_window_runs', { p_now: now }).throwOnError();
    // A week on, one more Friday comes into the horizon.
    expect((await fill('2026-12-24T06:00:00Z')).data).toBeGreaterThanOrEqual(1);
    expect((await fill('2026-12-24T06:00:00Z')).data).toBe(0);
    expect((await runsOf(id)).map((run) => run.pickup_on).at(-1)).toBe('2027-01-15');
  });

  it('a one-off that opens "now" has one run, open from the moment it was saved', async () => {
    const id = await saveAt(
      '2026-12-17T06:00:00Z',
      ramen({ repeatWeekdays: [], onceOn: '2026-12-19', opensAt: null }),
    );
    const runs = await runsOf(id);
    expect(runs).toHaveLength(1);
    expect(instant(runs[0]?.opens_at ?? '')).toBe('2026-12-17T06:00:00.000Z');
  });
});

describe('POST and PATCH /api/stores/:storeId/order-windows', () => {
  it('the fixture lists its items by name, so a suite that takes the first gets the same one every run', () => {
    const names = Object.keys(items);
    expect(names.length).toBeGreaterThan(1);
    expect(names).toEqual([...names].sort());
  });

  it('creates a pre-order with its runs and one event; saving it again unchanged leaves none', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    const window = res.body.orderWindow;
    expect(window).toMatchObject({
      name: 'Friday ramen night',
      repeatWeekdays: [5],
      opensAt: '09:00',
      cutoffAt: '17:00',
      items: [{ menuItemId: itemId, maxQty: 40, fixedOptionIds: [] }],
    });
    expect(window.runs.length).toBeGreaterThanOrEqual(3);
    expect(window.runs[0]).toMatchObject({ skipped: false, changed: false, orderCount: 0 });
    expect(await eventTypes(window.id)).toEqual(['order_window.saved']);

    const again = await update(window.id, ramen());
    expect(again.status).toBe(200);
    expect(again.body.orderWindow.runs.map((run: { id: string }) => run.id)).toEqual(
      window.runs.map((run: { id: string }) => run.id),
    );
    expect(await eventTypes(window.id)).toEqual(['order_window.saved']);
  });

  it('an edit moves only the runs without orders, and keeps every run its id', async () => {
    const window = (await create()).body.orderWindow;
    const [first, second] = window.runs as { id: string; pickupFrom: string }[];
    const order = (await placeOrder(customer1)).body.order.id as string;
    await supabaseAdmin
      .from('orders')
      .update({ window_run_id: first?.id })
      .eq('id', order)
      .throwOnError();

    const res = await update(window.id, ramen({ pickupFrom: '20:00', pickupUntil: '21:00' }));
    expect(res.status).toBe(200);
    const runs = res.body.orderWindow.runs as {
      id: string;
      pickupFrom: string;
      orderCount: number;
    }[];
    expect(runs[0]).toMatchObject({ id: first?.id, pickupFrom: first?.pickupFrom, orderCount: 1 });
    expect(runs[1]?.id).toBe(second?.id);
    expect(new Date(runs[1]?.pickupFrom ?? '').getTime()).toBe(
      new Date(second?.pickupFrom ?? '').getTime() + 30 * 60_000,
    );
    expect(await eventTypes(window.id)).toEqual(['order_window.saved', 'order_window.saved']);
  });

  /** An order on a run that was never paid for: an abandoned checkout, or one whose hold ran out. */
  async function unpaidOn(
    run: { id: string; pickupFrom: string },
    status: 'ABANDONED' | 'PENDING_PAYMENT',
  ) {
    const { data } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: customer1.id,
        store_id: storeId,
        store_name: 'Order windows test',
        customer_name: 'Test',
        total_paise: 10_000,
        estimated_ready_at: new Date().toISOString(),
        status,
        hold_expires_at: new Date(Date.now() - 1000).toISOString(),
        window_run_id: run.id,
        pickup_from: run.pickupFrom,
        pickup_until: new Date(Date.parse(run.pickupFrom) + 60 * 60_000).toISOString(),
      })
      .select('id')
      .single()
      .throwOnError();
    return data.id;
  }

  it('an abandoned checkout or a hold that ran out keeps no run at its old times, and is not counted', async () => {
    const window = (await create()).body.orderWindow;
    const [first, second] = window.runs as { id: string; pickupFrom: string }[];
    if (!first || !second) throw new Error('two runs expected');
    const ids = [await unpaidOn(first, 'ABANDONED'), await unpaidOn(second, 'PENDING_PAYMENT')];
    expect(
      (await api().get(`${base}${storeId}/order-windows`).set(auth(manager.token))).body
        .orderWindows[0].runs[0].orderCount,
    ).toBe(0);

    const res = await update(window.id, ramen({ pickupFrom: '20:00', pickupUntil: '21:00' }));
    expect(res.status).toBe(200);
    const runs = res.body.orderWindow.runs as {
      id: string;
      pickupFrom: string;
      orderCount: number;
    }[];
    for (const [i, was] of [first, second].entries()) {
      expect(runs[i]).toMatchObject({ id: was.id, orderCount: 0 });
      expect(Date.parse(runs[i]?.pickupFrom ?? '')).toBe(Date.parse(was.pickupFrom) + 30 * 60_000);
    }
    // A late payment places the order at the run's time (confirm_payment), so the copied times follow the run.
    const { data } = await supabaseAdmin
      .from('orders')
      .select('id, pickup_from')
      .in('id', ids)
      .throwOnError();
    for (const [i, id] of ids.entries()) {
      const row = data.find((o) => o.id === id);
      expect(Date.parse(row?.pickup_from ?? '')).toBe(Date.parse(runs[i]?.pickupFrom ?? ''));
    }

    // The checkout still paying is placed as it stands if its payment lands (confirm_payment): free to cancel until the
    // new pickup, as a move of the run alone gives it. The abandoned one is refused after the cutoff, so it gets nothing.
    const { data: moved } = await supabaseAdmin
      .from('order_window_runs')
      .select('id, cancel_until')
      .in('id', [first.id, second.id])
      .throwOnError();
    expect(moved.find((r) => r.id === first.id)?.cancel_until).toBeNull();
    expect(Date.parse(moved.find((r) => r.id === second.id)?.cancel_until ?? '')).toBe(
      Date.parse(runs[1]?.pickupFrom ?? ''),
    );
  });

  it('a change of the cutoff alone gives a checkout still paying no free cancel: its pickup never moved', async () => {
    const window = (await create()).body.orderWindow;
    const [first] = window.runs as { id: string; pickupFrom: string; cutoffAt: string }[];
    if (!first) throw new Error('a run expected');
    await unpaidOn(first, 'PENDING_PAYMENT');

    expect((await update(window.id, ramen({ cutoffAt: '18:00' }))).status).toBe(200);
    const { data } = await supabaseAdmin
      .from('order_window_runs')
      .select('cutoff_at, cancel_until')
      .eq('id', first.id)
      .single()
      .throwOnError();
    expect(Date.parse(data.cutoff_at)).toBe(Date.parse(first.cutoffAt) + 60 * 60_000);
    expect(data.cancel_until).toBeNull();
  });

  it('a day dropped from the schedule that only an abandoned checkout holds stops selling', async () => {
    const window = (await create()).body.orderWindow;
    const [first] = window.runs as { id: string; pickupFrom: string }[];
    if (!first) throw new Error('a run expected');
    await unpaidOn(first, 'ABANDONED');

    const skipped = async () =>
      (
        await supabaseAdmin
          .from('order_window_runs')
          .select('skipped')
          .eq('id', first.id)
          .single()
          .throwOnError()
      ).data.skipped;
    expect((await update(window.id, ramen({ repeatWeekdays: [4] }))).status).toBe(200);
    expect(await skipped()).toBe(true);
    // The day back in the schedule sells again: the skip was the save's, not a manager's.
    expect((await update(window.id, ramen())).status).toBe(200);
    expect(await skipped()).toBe(false);
  });

  it('a checkout paid while the save waits on its run keeps the run at its times', async () => {
    const window = (await create()).body.orderWindow;
    const [first] = window.runs as { id: string; pickupFrom: string }[];
    if (!first) throw new Error('a run expected');
    const id = await unpaidOn(first, 'ABANDONED');
    // A late payment as confirm_payment makes it: the run locked first, then the order placed, committed later.
    const paying = run('pnpm', [
      'exec',
      'supabase',
      'db',
      'query',
      `do $$ begin
         perform 1 from public.order_window_runs where id = '${first.id}' for update;
         update public.orders set status = 'PLACED', hold_expires_at = null where id = '${id}';
         perform pg_advisory_xact_lock(7782);
         -- Commits only once the save waits on the run, so the save read the order before it was paid.
         for i in 1..400 loop
           exit when exists (select 1 from pg_stat_activity
                              where pg_backend_pid() = any (pg_blocking_pids(pid)));
           perform pg_sleep(0.05);
         end loop;
         if not exists (select 1 from pg_stat_activity
                         where pg_backend_pid() = any (pg_blocking_pids(pid))) then
           raise exception 'the save never waited on the run';
         end if;
       end $$`,
    ]);
    try {
      waitForLock(7782, 'the payment');
      const res = await update(window.id, ramen({ pickupFrom: '20:00', pickupUntil: '21:00' }));
      expect(res.status).toBe(200);
      await paying;
      const runs = res.body.orderWindow.runs as {
        id: string;
        pickupFrom: string;
        orderCount: number;
      }[];
      expect(runs[0]).toMatchObject({ id: first.id, orderCount: 1 });
      expect(Date.parse(runs[0]?.pickupFrom ?? '')).toBe(Date.parse(first.pickupFrom));
    } finally {
      // A failed step above leaves the payment session polling: end it rather than wait out its loop.
      if (paying.child.exitCode === null) paying.child.kill();
      await settle(paying);
    }
  }, 40_000);

  it.each([
    [{ name: 'x'.repeat(ORDER_WINDOW_LIMITS.nameMax + 1) }, 'The name can be at most 40'],
    [{ name: '   ' }, 'Give the pre-order a name'],
    [{ opensDaysBefore: 0, opensAt: '18:00' }, 'Orders must open before they close'],
    [{ cutoffAt: '20:00' }, 'Orders must close by the time pickup starts'],
    [{ pickupUntil: '19:00' }, 'Pickup must end after it starts'],
    [{ opensDaysBefore: 14 }, 'Days before can be at most 13'],
    [{ repeatWeekdays: [8] }, 'Days are 1 (Monday) to 7'],
    [{ repeatWeekdays: [5, 5] }, 'A day is listed twice'],
    [{ onceOn: '2027-01-01' }, 'Choose a date for a one-off pre-order'],
    [{ repeatWeekdays: [], onceOn: null }, 'Choose a date for a one-off pre-order'],
    [{ opensAt: null }, 'A repeating pre-order needs the time orders open'],
    [{ maxOrders: 0 }, 'The most orders per pickup must be at least 1'],
    [{ items: [] }, 'Pick at least one item'],
  ])('%o → 400', async (overrides, message) => {
    const res = await create(ramen(overrides));
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.message).toContain(message);
  });

  it("the same item listed twice is 400, whatever the id's letter case", async () => {
    const res = await create(
      ramen({
        items: [
          { menuItemId: itemId, maxQty: null, fixedOptionIds: [] },
          { menuItemId: itemId.toUpperCase(), maxQty: null, fixedOptionIds: [] },
        ],
      }),
    );
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.message).toContain('An item is listed twice');
  });

  it("an item from another store's menu, or none at all, is 400", async () => {
    const { data: other } = await supabaseAdmin
      .from('menu_items')
      .select('id')
      .neq('store_id', storeId)
      .limit(1)
      .single()
      .throwOnError();
    for (const menuItemId of [other.id, '00000000-0000-4000-8000-000000000000']) {
      const res = await create(
        ramen({ items: [{ menuItemId, maxQty: null, fixedOptionIds: [] }] }),
      );
      expectError(res, 400, 'VALIDATION_ERROR');
    }
  });

  it('with options off, an item whose option group is required needs its fixed choice', async () => {
    const { data: group } = await supabaseAdmin
      .from('modifier_groups')
      .insert({ store_id: storeId, name: 'Size', min_select: 1, max_select: 1 })
      .select('id')
      .single()
      .throwOnError();
    try {
      const { data: options } = await supabaseAdmin
        .from('modifier_options')
        .insert([
          { group_id: group.id, name: 'Regular' },
          { group_id: group.id, name: 'Large' },
        ])
        .select('id')
        .throwOnError();
      await supabaseAdmin
        .from('menu_item_modifier_groups')
        .insert({ menu_item_id: itemId, group_id: group.id })
        .throwOnError();
      const withChoice = (fixedOptionIds: string[]) =>
        ramen({
          allowModifiers: false,
          items: [{ menuItemId: itemId, maxQty: null, fixedOptionIds }],
        });
      const ids = options.map((option) => option.id);

      expectError(await create(withChoice([])), 400, 'MODIFIER_CHOICE_REQUIRED');
      expectError(await create(withChoice(ids)), 400, 'MODIFIER_CHOICE_REQUIRED');
      const ok = await create(withChoice([ids[0] ?? '']));
      expect(ok.status).toBe(201);
      expect(ok.body.orderWindow.items[0].fixedOptionIds).toEqual([ids[0]]);
      // Options on: the customer picks, so no fixed choice is kept.
      const open = await create(ramen({ allowModifiers: true }));
      expect(open.body.orderWindow.items[0].fixedOptionIds).toEqual([]);
    } finally {
      await supabaseAdmin.from('modifier_groups').delete().eq('id', group.id).throwOnError();
    }
  });

  it('an unknown or deleted pre-order is 404', async () => {
    expectError(await update('00000000-0000-4000-8000-000000000000', ramen()), 404, 'NOT_FOUND');
    expectError(await update('not-an-id', ramen()), 404, 'NOT_FOUND');
  });
});

describe('the audit of a pre-order', () => {
  it('an edit of its items alone is audited with the old and new items; the same save again is not', async () => {
    const window = (await create()).body.orderWindow;
    const audited = async () => {
      const { data } = await supabaseAdmin
        .from('audit_log')
        .select('action, store_id, changes')
        .eq('entity_type', 'order_window')
        .eq('entity_id', window.id)
        .order('id')
        .throwOnError();
      return data.filter((row) => (row.changes as Record<string, unknown>).items !== undefined);
    };
    const fewer = ramen({ items: [{ menuItemId: itemId, maxQty: 20, fixedOptionIds: [] }] });
    const before = (await audited()).length;
    expect((await update(window.id, fewer)).status).toBe(200);
    expect((await update(window.id, fewer)).status).toBe(200);
    const rows = await audited();
    expect(rows).toHaveLength(before + 1);
    const last = rows[rows.length - 1];
    expect(last?.action).toBe('order_window.changed');
    expect(last?.store_id).toBe(storeId);
    const [oldItems, newItems] = (last?.changes as { items: { max_qty: number }[][] }).items;
    expect(oldItems?.[0]?.max_qty).toBe(40);
    expect(newItems?.[0]?.max_qty).toBe(20);
  });
});

describe('PATCH /api/stores/:storeId/order-windows/:id/runs/:runId', () => {
  it('skips one run alone, once', async () => {
    const window = (await create()).body.orderWindow;
    const runId = window.runs[1].id as string;
    const res = await changeRun(window.id, runId, { skipped: true });
    expect(res.status).toBe(200);
    expect(res.body.orderWindow.runs.map((run: { skipped: boolean }) => run.skipped)).toEqual(
      window.runs.map((_: unknown, i: number) => i === 1),
    );
    expect(res.body.orderWindow.runs[1].changed).toBe(true);
    expect(await eventTypes(runId)).toEqual(['order_window.run_skipped']);

    expect((await changeRun(window.id, runId, { skipped: true })).status).toBe(200);
    expect(await eventTypes(runId)).toEqual(['order_window.run_skipped']);

    // A run changed by hand stays as it is when the window is edited.
    await update(window.id, ramen({ pickupFrom: '20:00', pickupUntil: '21:00' }));
    const [skipped] = (await runsOf(window.id)).filter((run) => run.id === runId);
    expect(skipped?.skipped).toBe(true);
  });

  it("moves one run's times and leaves the others", async () => {
    const window = (await create()).body.orderWindow;
    const [first, second] = window.runs as { id: string; pickupOn: string; pickupFrom: string }[];
    const res = await changeRun(window.id, second?.id ?? '', {
      pickupOn: second?.pickupOn,
      opensDaysBefore: 3,
      opensAt: '09:00',
      cutoffDaysBefore: 0,
      cutoffAt: '16:00',
      pickupFrom: '18:00',
      pickupUntil: '19:00',
    });
    expect(res.status).toBe(200);
    const runs = res.body.orderWindow.runs as { id: string; pickupFrom: string }[];
    expect(runs[0]?.pickupFrom).toBe(first?.pickupFrom);
    expect(new Date(runs[1]?.pickupFrom ?? '').getTime()).toBe(
      new Date(second?.pickupFrom ?? '').getTime() - 90 * 60_000,
    );
    expect(await eventTypes(second?.id ?? '')).toEqual(['order_window.run_changed']);
    // The editor starts from this run as it now stands, in the store's clock.
    expect(res.body.orderWindow.runs[1].local).toEqual({
      opensDaysBefore: 3,
      opensAt: '09:00',
      cutoffDaysBefore: 0,
      cutoffAt: '16:00',
      pickupFrom: '18:00',
      pickupUntil: '19:00',
    });
  });

  it('a run moved to another day still stands for its own: neither the daily job nor an edit makes it again', async () => {
    // One clock throughout (Thursday 7 January 2027, 10:00 IST), so the horizon cannot move between the calls.
    const now = '2027-01-07T04:30:00Z';
    const id = await saveAt(now);
    const before = await runsOf(id);
    expect(before[0]?.pickup_on).toBe('2027-01-08');
    const { data: moved } = await supabaseAdmin
      .rpc('change_order_window_run', {
        p_store_id: storeId,
        p_window_id: id,
        p_run_id: before[0]?.id ?? '',
        p_change: {
          pickupOn: '2027-01-09',
          cutoffDaysBefore: 0,
          cutoffAt: '17:00',
          pickupFrom: '19:30',
          pickupUntil: '20:30',
        },
        p_now: now,
      })
      .throwOnError();
    expect(moved).toBe(true);

    const { data: added } = await supabaseAdmin
      .rpc('fill_order_window_runs', { p_now: now, p_window_id: id })
      .throwOnError();
    expect(added).toBe(0);
    const { items: windowItems, ...window } = ramen({ pickupUntil: '21:00' });
    await supabaseAdmin
      .rpc('save_order_window', {
        p_store_id: storeId,
        p_window_id: id,
        p_window: window,
        p_items: windowItems,
        p_now: now,
      })
      .throwOnError();
    const after = await runsOf(id);
    expect(after).toHaveLength(before.length);
    expect(after.some((run) => run.pickup_on === '2027-01-08')).toBe(false);
  });

  it('a change that leaves the opening out keeps it as stored: an opens-now run weeks ahead, to the second', async () => {
    const day = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const window = (await create(ramen({ repeatWeekdays: [], onceOn: day, opensAt: null }))).body
      .orderWindow;
    const run = window.runs[0] as {
      id: string;
      pickupOn: string;
      opensAt: string;
      local: { opensDaysBefore: number };
    };
    expect(run.local.opensDaysBefore).toBeGreaterThan(ORDER_WINDOW_LIMITS.daysBeforeMax);
    const { opensDaysBefore: _days, opensAt: _at, ...rest } = run.local as Record<string, unknown>;
    const same = await changeRun(window.id, run.id, { ...rest, pickupOn: run.pickupOn });
    expect(same.status).toBe(200);
    expect(same.body.orderWindow.runs[0].changed).toBe(false);
    expect(same.body.orderWindow.runs[0].opensAt).toBe(run.opensAt);
    expect(await eventTypes(run.id)).toEqual([]);

    const later = await changeRun(window.id, run.id, {
      ...rest,
      pickupOn: run.pickupOn,
      pickupUntil: '21:00',
    });
    expect(later.status).toBe(200);
    expect(later.body.orderWindow.runs[0].opensAt).toBe(run.opensAt);
    // Half an opening is refused: both or neither.
    expectError(
      await changeRun(window.id, run.id, { ...rest, pickupOn: run.pickupOn, opensAt: '09:00' }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it("onto another run's day is 400, and times out of order are 400", async () => {
    const window = (await create()).body.orderWindow;
    const [first, second] = window.runs as { id: string; pickupOn: string }[];
    const times = {
      opensDaysBefore: 3,
      opensAt: '09:00',
      cutoffDaysBefore: 0,
      cutoffAt: '17:00',
      pickupFrom: '19:30',
      pickupUntil: '20:30',
    };
    const res = await changeRun(window.id, second?.id ?? '', {
      ...times,
      pickupOn: first?.pickupOn,
    });
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.message).toContain('already has a pickup on that day');
    expectError(
      await changeRun(window.id, second?.id ?? '', {
        ...times,
        pickupOn: second?.pickupOn,
        cutoffAt: '21:00',
      }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it("another pre-order's run, or an unknown one, is 404", async () => {
    const a = (await create()).body.orderWindow;
    const b = (await create(ramen({ name: 'Saturday momos', repeatWeekdays: [6] }))).body
      .orderWindow;
    expectError(await changeRun(a.id, b.runs[0].id, { skipped: true }), 404, 'NOT_FOUND');
    expectError(await changeRun(a.id, 'nope', { skipped: true }), 404, 'NOT_FOUND');
  });
});

describe('DELETE /api/stores/:storeId/order-windows/:id', () => {
  it('after orders close, a run without orders still goes: its pickup is not over', async () => {
    // Thursday 7 January 2027, 10:00 IST; then Friday 18:00 IST, after the 17:00 cutoff, before the 19:30 pickup.
    const id = await saveAt('2027-01-07T04:30:00Z');
    expect((await runsOf(id))[0]?.pickup_on).toBe('2027-01-08');
    await supabaseAdmin
      .rpc('delete_order_window', {
        p_store_id: storeId,
        p_window_id: id,
        p_now: '2027-01-08T12:30:00Z',
      })
      .throwOnError();
    expect(await runsOf(id)).toEqual([]);
  });

  it('ends the pre-order; its runs with orders stay; a repeat changes nothing', async () => {
    const window = (await create()).body.orderWindow;
    const kept = window.runs[0].id as string;
    const order = (await placeOrder(customer1)).body.order.id as string;
    await supabaseAdmin
      .from('orders')
      .update({ window_run_id: kept })
      .eq('id', order)
      .throwOnError();

    const del = () =>
      api().delete(`${base}${storeId}/order-windows/${window.id}`).set(auth(manager.token));
    expect((await del()).status).toBe(204);
    expect((await del()).status).toBe(204);
    expect((await runsOf(window.id)).map((run) => run.id)).toEqual([kept]);
    expect(await eventTypes(window.id)).toEqual(['order_window.saved', 'order_window.deleted']);
    expectError(
      await api().get(`${base}${storeId}/order-windows/${window.id}`).set(auth(manager.token)),
      404,
      'NOT_FOUND',
    );
    const list = await api().get(`${base}${storeId}/order-windows`).set(auth(manager.token));
    expect(list.body.orderWindows).toEqual([]);
  });
});

describe('who may manage pre-orders', () => {
  it('a STAFF member is refused', async () => {
    expectError(await create(ramen(), staff), 403, 'FORBIDDEN');
    expectError(
      await api().get(`${base}${storeId}/order-windows`).set(auth(staff.token)),
      403,
      'FORBIDDEN',
    );
  });
});

testAuthMatrix('GET /api/stores/:storeId/order-windows', (http) =>
  http.get(`${base}00000000-0000-4000-8000-000000000000/order-windows`),
);

testStoreIsolation(
  'GET /api/stores/:storeId/order-windows/:windowId',
  (http, store, windowId) => http.get(`${base}${store}/order-windows/${windowId}`),
  async (store) => {
    const { data: item } = await supabaseAdmin
      .from('menu_items')
      .insert({
        store_id: store,
        name: 'Ramen',
        description: 'A bowl of ramen',
        price_paise: 25000,
      })
      .select('id')
      .single()
      .throwOnError();
    const { data } = await supabaseAdmin
      .rpc('save_order_window', {
        p_store_id: store,
        p_window_id: null as unknown as string,
        p_window: { ...ramen(), items: undefined },
        p_items: [{ menuItemId: item.id, maxQty: null, fixedOptionIds: [] }],
      })
      .throwOnError();
    return data;
  },
  'MANAGER',
);
