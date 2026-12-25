// P7-B PR 11: placing a pre-order. create_checkout's run branch at the RPC (the cutoff on an injected clock, the run's
// limits under concurrent checkouts, a mixed cart, fixed choices, notes, an abandoned place given back), confirm_payment's
// (PLACED with the pickup day's token, a late payment after the cutoff refunded), then POST /api/checkout, the quote and
// the public menu with the order_windows flag on and off. Destructive (local only): it moves money and stock.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PostgrestError } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RUNS_LISTED } from '../../src/domain/preorder';
import { listStoreRuns } from '../../src/services/preorder.service';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError, menuPath } from '../setup/helpers';
import { SEED_CHECKOUT_ARGS, payAtRpc, placePaidOrder } from '../setup/payments';
import { auth, customer1, customer2, menuItem, storeId, useOrdersFixture } from '../setup/orders';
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

beforeAll(() => setFlag(false));
afterEach(resetPreorders);

async function orderRow(id: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select(
      'status, window_run_id, pickup_from, pickup_until, estimated_ready_at, promised_ready_at, sla_deadline, business_date, pickup_token, policy_snapshot',
    )
    .eq('id', id)
    .single()
    .throwOnError();
  return data;
}

afterAll(() => setFlag(false));

describe('create_checkout: a pre-order run', () => {
  it('takes an order a second before the cutoff and refuses one at it, on the injected clock', async () => {
    const { runId, cutoffAt } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const before = await checkoutRpc([line('Cold Coffee')], {
      runId,
      now: new Date(cutoffAt.getTime() - 1000),
    });
    expect(before.error).toBeNull();
    const atCutoff = await checkoutRpc([line('Cold Coffee')], { runId, now: cutoffAt });
    expect(atCutoff.error?.message).toBe('ORDER_WINDOW_CLOSED');

    const order = await orderRow(before.data as string);
    expect(order.window_run_id).toBe(runId);
    expect(new Date(order.estimated_ready_at).getTime()).toBe(
      new Date(order.pickup_from ?? '').getTime(),
    );
  });

  it('refuses a run not open yet, a skipped one, and another store’s run id', async () => {
    const later = await preorder({ items: [{ name: 'Cold Coffee' }], opensAt: at(30 * MINUTE) });
    expect((await checkoutRpc([line('Cold Coffee')], { runId: later.runId })).error?.message).toBe(
      'ORDER_WINDOW_CLOSED',
    );
    const skipped = await preorder({ items: [{ name: 'Espresso' }] });
    await supabaseAdmin
      .from('order_window_runs')
      .update({ skipped: true })
      .eq('id', skipped.runId)
      .throwOnError();
    expect((await checkoutRpc([line('Espresso')], { runId: skipped.runId })).error?.message).toBe(
      'ORDER_WINDOW_CLOSED',
    );
    expect((await checkoutRpc([line('Espresso')], { runId: randomUUID() })).error?.message).toBe(
      'ORDER_WINDOW_CLOSED',
    );
  });

  it('holds max_orders when two checkouts race at the boundary: one wins, one is told it is full', async () => {
    const { runId, cutoffAt } = await preorder({ items: [{ name: 'Cold Coffee' }], maxOrders: 1 });
    const now = new Date(cutoffAt.getTime() - 1000);
    const results = await Promise.all([
      checkoutRpc([line('Cold Coffee')], { runId, now }),
      checkoutRpc([line('Cold Coffee')], { runId, now, userId: customer2.id }),
    ]);
    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    expect(results.filter((r) => r.error?.message === 'ORDER_WINDOW_FULL')).toHaveLength(1);
  });

  it('holds an item’s max_qty under concurrent checkouts, and names what is left', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee', maxQty: 3 }] });
    const results = await Promise.all(
      [1, 2, 3].map(() => checkoutRpc([line('Cold Coffee', 2)], { runId, userId: customer2.id })),
    );
    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    const refused = results.filter((r) => r.error?.message === 'ORDER_WINDOW_FULL');
    expect(refused).toHaveLength(2);
    expect(JSON.parse(refused[0]?.error?.details ?? '{}')).toMatchObject({ available: 1 });
  });

  it('gives a place back when its checkout is abandoned', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }], maxOrders: 1 });
    const first = await checkoutRpc([line('Cold Coffee')], { runId });
    expect((await checkoutRpc([line('Cold Coffee')], { runId })).error?.message).toBe(
      'ORDER_WINDOW_FULL',
    );
    await supabaseAdmin
      .rpc('abandon_checkout', { p_order_id: first.data as string, p_reason: 'CUSTOMER_CANCELLED' })
      .throwOnError();
    expect((await checkoutRpc([line('Cold Coffee')], { runId })).error).toBeNull();
  });

  it('refuses a cart mixing the run’s items with others, or with another run’s', async () => {
    const ramen = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await preorder({ items: [{ name: 'Espresso' }] });
    const ordinary = await checkoutRpc([line('Cold Coffee'), line('Veg Sandwich')], {
      runId: ramen.runId,
    });
    expect(ordinary.error?.message).toBe('ORDER_WINDOW_MIXED');
    const twoRuns = await checkoutRpc([line('Cold Coffee'), line('Espresso')], {
      runId: ramen.runId,
    });
    expect(twoRuns.error?.message).toBe('ORDER_WINDOW_MIXED');
  });

  it('with the flag on and no run, refuses a pre-order item; an ordinary cart is unchanged', async () => {
    await preorder({ items: [{ name: 'Cold Coffee' }] });
    expect((await checkoutRpc([line('Cold Coffee')], { preordersOn: true })).error?.message).toBe(
      'ORDER_WINDOW_CLOSED',
    );
    expect((await checkoutRpc([line('Veg Sandwich')], { preordersOn: true })).error).toBeNull();
    // Off (and before this PR's API): the item sells as an ordinary one.
    expect((await checkoutRpc([line('Cold Coffee')])).error).toBeNull();
  });

  it('skips the store’s open check for a pre-order; an ordinary order is still refused', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await supabaseAdmin.from('stores').update({ is_open: false }).eq('id', storeId).throwOnError();
    expect((await checkoutRpc([line('Cold Coffee')], { runId })).error).toBeNull();
    expect((await checkoutRpc([line('Veg Sandwich')])).error?.message).toBe('STORE_CLOSED');
  });

  it('takes notes only where the window and the store allow them, and keeps them on the order', async () => {
    const quiet = await preorder({ items: [{ name: 'Cold Coffee' }] });
    expect(
      (await checkoutRpc([line('Cold Coffee')], { runId: quiet.runId, note: 'hi' })).error?.message,
    ).toBe('NOTE_NOT_ALLOWED');
    expect(
      (await checkoutRpc([line('Cold Coffee', 1, { note: 'no ice' })], { runId: quiet.runId }))
        .error?.message,
    ).toBe('NOTE_NOT_ALLOWED');

    const chatty = await preorder({ items: [{ name: 'Espresso' }], allowNotes: true });
    const placed = await checkoutRpc([line('Espresso', 1, { note: 'extra hot' })], {
      runId: chatty.runId,
      note: 'at 8',
    });
    expect(placed.error).toBeNull();
    const { data: lines } = await supabaseAdmin
      .from('order_items')
      .select('note')
      .eq('order_id', placed.data as string)
      .throwOnError();
    expect(lines).toEqual([{ note: 'extra hot' }]);

    await supabaseAdmin
      .from('stores')
      .update({ allow_order_notes: false })
      .eq('id', storeId)
      .throwOnError();
    expect((await checkoutRpc([line('Veg Sandwich')], { note: 'hi' })).error?.message).toBe(
      'NOTE_NOT_ALLOWED',
    );
    expect((await checkoutRpc([line('Veg Sandwich')])).error).toBeNull();
  });

  it('cooks the fixed choice when options are off, and refuses options sent', async () => {
    const item = menuItem('Cappuccino');
    const { data: group } = await supabaseAdmin
      .from('modifier_groups')
      .insert({ store_id: storeId, name: 'Size', min_select: 1, max_select: 1 })
      .select('id')
      .single()
      .throwOnError();
    const { data: options } = await supabaseAdmin
      .from('modifier_options')
      .insert([
        { group_id: group.id, name: 'Regular', price_delta_paise: 0, is_default: true },
        { group_id: group.id, name: 'Large', price_delta_paise: 3000, is_default: false },
      ])
      .select('id, name')
      .throwOnError();
    const large = options.find((o) => o.name === 'Large')?.id ?? '';
    await supabaseAdmin
      .from('menu_item_modifier_groups')
      .insert({ menu_item_id: item.id, group_id: group.id })
      .throwOnError();
    try {
      const { runId } = await preorder({ items: [{ name: 'Cappuccino', fixed: [large] }] });
      const sent = await checkoutRpc([line('Cappuccino', 1, { modifier_option_ids: [large] })], {
        runId,
      });
      expect(sent.error?.message).toBe('MODIFIERS_NOT_ALLOWED');

      const fixed = await supabaseAdmin.rpc('create_checkout', {
        p_user_id: customer1.id,
        p_store_id: storeId,
        p_customer_name: 'Ann',
        p_lines: [line('Cappuccino', 1, { unit_price_paise: (item.price + 30) * 100 })],
        ...SEED_CHECKOUT_ARGS,
        p_modifiers_enabled: true,
        p_window_run_id: runId,
      });
      expect(fixed.error).toBeNull();
      const { data: made } = await supabaseAdmin
        .from('order_items')
        .select(
          'unit_price_paise, requested_modifier_option_ids, order_item_modifiers (option_name)',
        )
        .eq('order_id', fixed.data as string)
        .single()
        .throwOnError();
      expect(made).toMatchObject({
        unit_price_paise: (item.price + 30) * 100,
        requested_modifier_option_ids: [],
        order_item_modifiers: [{ option_name: 'Large' }],
      });
    } finally {
      await supabaseAdmin.rpc('reset_demo_orders').throwOnError();
      await supabaseAdmin.from('modifier_groups').delete().eq('id', group.id).throwOnError();
    }
  });
});

describe('confirm_payment: a pre-order', () => {
  /** A pre-order whose payment page was reached (the payment attached) before its hold ran out; pay() lands it late. */
  async function abandonedAfterPaying(runId: string, quantity: number) {
    const orderId = (await checkoutRpc([line('Cold Coffee', quantity)], { runId })).data as string;
    const gatewayOrderId = randomUUID();
    const total = menuItem('Cold Coffee').price * 100 * quantity;
    await supabaseAdmin
      .rpc('attach_payment', {
        p_order_id: orderId,
        p_provider: 'fake',
        p_gateway_order_id: gatewayOrderId,
        p_amount_paise: total,
      })
      .throwOnError();
    await supabaseAdmin
      .rpc('abandon_checkout', { p_order_id: orderId, p_reason: 'HOLD_EXPIRED' })
      .throwOnError();
    const pay = async () =>
      (
        await supabaseAdmin
          .rpc('confirm_payment', {
            p_order_id: orderId,
            p_provider: 'fake',
            p_gateway_order_id: gatewayOrderId,
            p_amount_paise: total,
            p_method: 'upi',
            p_paid_at: new Date().toISOString(),
            p_acceptance_enabled: false,
          })
          .throwOnError()
      ).data;
    return { orderId, pay };
  }

  it('is PLACED, never awaiting acceptance, promised for its pickup, with the pickup day’s token', async () => {
    await supabaseAdmin
      .from('stores')
      .update({ acceptance_mode: 'ALL' })
      .eq('id', storeId)
      .throwOnError();
    const pickupFrom = at(3 * 24 * 60 * MINUTE);
    const { runId } = await preorder({
      items: [{ name: 'Cold Coffee' }],
      cutoffAt: at(60 * MINUTE),
      pickupFrom,
    });
    const placed = await checkoutRpc([line('Cold Coffee')], { runId });
    expect(await payAtRpc(placed.data as string, { acceptance: true })).toBe('PLACED');

    const order = await orderRow(placed.data as string);
    expect(new Date(order.promised_ready_at ?? '').getTime()).toBe(pickupFrom.getTime());
    expect(new Date(order.sla_deadline ?? '').getTime()).toBe(
      new Date(order.pickup_until ?? '').getTime(),
    );
    const pickupDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      pickupFrom,
    );
    expect(order.business_date).toBe(pickupDay);
    expect(order.pickup_token).not.toBeNull();
  });

  it('refunds in full a payment landing after its abandoned place’s run closed', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const { orderId, pay } = await abandonedAfterPaying(runId, 1);
    await supabaseAdmin
      .from('order_window_runs')
      .update({ opens_at: at(-120 * MINUTE).toISOString(), cutoff_at: at(-MINUTE).toISOString() })
      .eq('id', runId)
      .throwOnError();
    expect(await pay()).toBe('REJECTED');
    const { data: refunds } = await supabaseAdmin
      .from('refunds')
      .select('reason')
      .eq('order_id', orderId)
      .throwOnError();
    expect(refunds).toEqual([{ reason: 'LATE_PAYMENT' }]);
    const { data: broken } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
    expect(broken).toEqual([]);
  });

  it('refunds a late payment whose item’s max_qty went to others meanwhile, and places one that still fits', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee', maxQty: 3 }] });
    const late = await abandonedAfterPaying(runId, 2);
    expect(
      (await checkoutRpc([line('Cold Coffee', 2)], { runId, userId: customer2.id })).error,
    ).toBeNull();
    expect(await late.pay()).toBe('REJECTED');

    const fits = await abandonedAfterPaying(runId, 1);
    expect(await fits.pay()).toBe('PLACED');
    const { data: broken } = await supabaseAdmin.rpc('ledger_integrity').throwOnError();
    expect(broken).toEqual([]);
  });
});

describe('POST /api/checkout with order_windows on', () => {
  const body = (items: { menuItemId: string; quantity: number; note?: string }[], extra = {}) => ({
    storeId,
    items,
    ...extra,
  });
  const item = (name: string, extra = {}) => ({
    menuItemId: menuItem(name).id,
    quantity: 1,
    ...extra,
  });

  it('places a pre-order for the open run a client from before pre-orders did not name, and walks it to PLACED', async () => {
    await setFlag(true);
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const quote = await api()
      .post('/api/checkout/quote')
      .set(auth(customer1.token))
      .send(body([item('Cold Coffee')]));
    expect(quote.status).toBe(200);
    expect(quote.body.quote.preorder).toMatchObject({
      runId,
      name: expect.stringContaining('Ramen night'),
    });
    expect(quote.body.quote.cancellationPolicy.summary).toMatch(
      /^Free to cancel until .+ After that, no cancellation or refund\.$/,
    );

    const placed = await placePaidOrder(auth(customer1.token), body([item('Cold Coffee')]));
    expect(placed.status).toBe(201);
    const order = placed.body.order;
    expect(order).toMatchObject({ status: 'PLACED', preorder: { runId } });
    const row = await orderRow(order.id);
    expect((row.policy_snapshot as { summary: string }).summary).toBe(
      quote.body.quote.cancellationPolicy.summary,
    );

    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('type, payload')
      .eq('aggregate_id', order.id)
      .order('occurred_at')
      .throwOnError();
    expect(events.map((e) => e.type)).toEqual(['order.checkout_started', 'order.placed']);
    expect(events[0]?.payload).toMatchObject({ windowRunId: runId });
  });

  it('answers the database’s refusals in the API’s words', async () => {
    await setFlag(true);
    await preorder({ items: [{ name: 'Cold Coffee' }] });
    const mixed = await api()
      .post('/api/checkout/quote')
      .set(auth(customer1.token))
      .send(body([item('Cold Coffee'), item('Veg Sandwich')]));
    expect(mixed.status).toBe(400);
    expect(mixed.body.error).toMatchObject({
      code: 'ORDER_WINDOW_MIXED',
      details: { kind: 'preorder' },
    });

    const noted = await api()
      .post('/api/checkout/quote')
      .set(auth(customer1.token))
      .send(body([item('Cold Coffee')], { note: 'hi' }));
    expect(noted.status).toBe(400);
    expect(noted.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { field: 'note' },
    });

    const closed = await api()
      .post('/api/checkout/quote')
      .set(auth(customer1.token))
      .send(body([item('Cold Coffee')], { windowRunId: randomUUID() }));
    expect(closed.status).toBe(400);
    expect(closed.body.error.code).toBe('ORDER_WINDOW_CLOSED');
  });

  it('places a pre-order while the store is closed', async () => {
    await setFlag(true);
    await preorder({ items: [{ name: 'Cold Coffee' }] });
    await supabaseAdmin.from('stores').update({ is_open: false }).eq('id', storeId).throwOnError();
    invalidate();
    const ordinary = await placePaidOrder(auth(customer1.token), body([item('Veg Sandwich')]));
    expect(ordinary.body.error?.code).toBe('STORE_CLOSED');
    expect((await placePaidOrder(auth(customer1.token), body([item('Cold Coffee')]))).status).toBe(
      201,
    );
  });

  it('with the flag off, sells a pre-order item as an ordinary one, as before', async () => {
    await preorder({ items: [{ name: 'Cold Coffee' }] });
    const placed = await placePaidOrder(auth(customer1.token), body([item('Cold Coffee')]));
    expect(placed.status).toBe(201);
    expect(placed.body.order.preorder).toBeNull();
  });
});

describe('the public menu with order_windows on', () => {
  const menuItemOf = async (name: string) => {
    const res = await api().get(await menuPath());
    expect(res.status).toBe(200);
    type Shown = {
      id: string;
      isAvailable: boolean;
      preorder: { runId: string; state: string; itemLeft: number | null }[] | null;
    };
    const items = (res.body.categories as { items: Shown[] }[]).flatMap((c) => c.items);
    const found = items.find((i) => i.id === menuItem(name).id);
    if (!found) throw new Error(`${name} is not on the menu`);
    return found;
  };

  it('lists an item’s open run with what is left, and the count drops after a checkout (the cache is dropped)', async () => {
    await setFlag(true);
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee', maxQty: 5 }] });
    const before = await menuItemOf('Cold Coffee');
    expect(before.isAvailable).toBe(true);
    expect(before.preorder).toEqual([
      expect.objectContaining({ runId, state: 'OPEN', itemLeft: 5 }),
    ]);
    expect((await menuItemOf('Veg Sandwich')).preorder).toBeNull();

    const placed = await api()
      .post('/api/checkout')
      .set(auth(customer1.token))
      .send({
        storeId,
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 2 }],
        idempotencyKey: randomUUID(),
        policyVersion: 0,
        customerPhone: '9876543210',
      });
    expect(placed.status).toBe(201);
    expect((await menuItemOf('Cold Coffee')).preorder?.[0]?.itemLeft).toBe(3);
  });

  it('counts what is left over hundreds of runs: one GET naming every run id overflowed the URL (perf-auditor)', async () => {
    await setFlag(true);
    const { windowId, runId } = await preorder({ items: [{ name: 'Cold Coffee', maxQty: 5 }] });
    expect((await checkoutRpc([line('Cold Coffee', 2)], { runId })).error).toBeNull();
    const DAY = 24 * 60 * MINUTE;
    await supabaseAdmin
      .from('order_window_runs')
      .insert(
        Array.from({ length: 240 }, (_, i) => {
          const opens = at((i + 1) * DAY);
          const pickup = new Date(opens.getTime() + 120 * MINUTE);
          return {
            window_id: windowId,
            store_id: storeId,
            occurrence_on: new Date(Date.UTC(2030, 0, 1 + i)).toISOString().slice(0, 10),
            pickup_on: pickup.toISOString().slice(0, 10),
            opens_at: opens.toISOString(),
            cutoff_at: new Date(opens.getTime() + 60 * MINUTE).toISOString(),
            pickup_from: pickup.toISOString(),
            pickup_until: new Date(pickup.getTime() + 60 * MINUTE).toISOString(),
          };
        }),
      )
      .throwOnError();
    invalidate(`menu:${storeId}`);
    expect((await menuItemOf('Cold Coffee')).preorder?.[0]?.itemLeft).toBe(3);
  });

  // The price shown is the price charged: a run made one fixed way prices its fixed choice in, on the menu as at checkout.
  it('shows a fixed choice’s price on the run, and checkout takes that price', async () => {
    const item = menuItem('Cappuccino');
    const setModifiers = async (enabled: boolean) => {
      await supabaseAdmin
        .from('feature_flags')
        .update({ enabled })
        .eq('key', 'modifiers')
        .throwOnError();
      invalidate();
    };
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
          { group_id: group.id, name: 'Regular', price_delta_paise: 0, is_default: true },
          { group_id: group.id, name: 'Large', price_delta_paise: 3000, is_default: false },
        ])
        .select('id, name')
        .throwOnError();
      const large = options.find((o) => o.name === 'Large')?.id ?? '';
      await supabaseAdmin
        .from('menu_item_modifier_groups')
        .insert({ menu_item_id: item.id, group_id: group.id })
        .throwOnError();
      await setFlag(true);
      await setModifiers(true);
      await preorder({ items: [{ name: 'Cappuccino', fixed: [large] }] });
      const shown = (await menuItemOf('Cappuccino')) as unknown as {
        preorder: { price: number; fixedChoices: string[] }[];
      };
      expect(shown.preorder[0]).toMatchObject({ price: item.price + 30, fixedChoices: ['Large'] });

      const placed = await placePaidOrder(auth(customer1.token), {
        storeId,
        items: [{ menuItemId: item.id, quantity: 1, expectedUnitPrice: item.price + 30 }],
      });
      expect(placed.status).toBe(201);

      // Checkout refuses a switched-off fixed choice, so the menu stops offering the item; with options off
      // altogether it cooks none, and the item is offered again.
      await supabaseAdmin
        .from('modifier_options')
        .update({ is_available: false })
        .eq('id', large)
        .throwOnError();
      invalidate(`menu:${storeId}`);
      expect((await menuItemOf('Cappuccino')).isAvailable).toBe(false);
      await setModifiers(false);
      expect((await menuItemOf('Cappuccino')).isAvailable).toBe(true);
    } finally {
      await setModifiers(false);
      await supabaseAdmin.rpc('reset_demo_orders').throwOnError();
      await supabaseAdmin.from('modifier_groups').delete().eq('id', group.id).throwOnError();
    }
  });

  it('shows an item whose pre-order opens later as unavailable, with the run to come', async () => {
    await setFlag(true);
    const { runId } = await preorder({ items: [{ name: 'Espresso' }], opensAt: at(30 * MINUTE) });
    const espresso = await menuItemOf('Espresso');
    expect(espresso.isAvailable).toBe(false);
    expect(espresso.preorder).toEqual([expect.objectContaining({ runId, state: 'UPCOMING' })]);
    await setFlag(false);
    const off = await menuItemOf('Espresso');
    expect(off.preorder).toBeNull();
    expect(off.isAvailable).toBe(true);
  });
});

describe('round 3 review: a closed run, the conflict answer, the board lane', () => {
  it('create_checkout refuses a run the close sweep has closed, though its cutoff is still ahead', async () => {
    const run = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await supabaseAdmin
      .from('order_window_runs')
      .update({ closed_at: new Date().toISOString() })
      .eq('id', run.runId)
      .throwOnError();
    expect((await checkoutRpc([line('Cold Coffee')], { runId: run.runId })).error?.message).toBe(
      'ORDER_WINDOW_CLOSED',
    );
  });

  it('a policy saved while checkout waited for the store answers with the pre-order’s terms', async () => {
    await setFlag(true);
    await preorder({ items: [{ name: 'Cold Coffee' }] });
    const real = supabaseAdmin.rpc.bind(supabaseAdmin);
    // The store's policy changes between the API's check and create_checkout's lock on the store.
    const spy = vi.spyOn(supabaseAdmin, 'rpc').mockImplementation(((fn: string, args: object) => {
      if (fn !== 'create_checkout') return real(fn as 'create_checkout', args as never);
      const raised = new PostgrestError({
        message: 'POLICY_CHANGED',
        details: '{}',
        hint: '',
        code: 'P0001',
      });
      return { throwOnError: () => Promise.reject(raised) };
    }) as unknown as typeof supabaseAdmin.rpc);
    try {
      const res = await placePaidOrder(auth(customer1.token), {
        storeId,
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
      });
      expectError(res, 409, 'POLICY_CHANGED');
      expect(res.body.error.details.summary).toMatch(/^Free to cancel until /);
    } finally {
      spy.mockRestore();
    }
  });

  it('the board lists a live run behind a lane’s worth of runs of a deleted pre-order with nothing to cook', async () => {
    await setFlag(true);
    const gone = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const day = 24 * 60 * MINUTE;
    await supabaseAdmin
      .from('order_window_runs')
      .insert(
        Array.from({ length: RUNS_LISTED }, (_, i) => {
          const from = at((i + 2) * day);
          const date = from.toISOString().slice(0, 10);
          return {
            window_id: gone.windowId,
            store_id: storeId,
            occurrence_on: date,
            pickup_on: date,
            opens_at: at(-60 * MINUTE).toISOString(),
            cutoff_at: at((i + 2) * day - 60 * MINUTE).toISOString(),
            pickup_from: from.toISOString(),
            pickup_until: at((i + 2) * day + 60 * MINUTE).toISOString(),
          };
        }),
      )
      .throwOnError();
    await supabaseAdmin
      .from('order_windows')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', gone.windowId)
      .throwOnError();
    const live = await preorder({
      items: [{ name: 'Veg Sandwich' }],
      pickupFrom: at((RUNS_LISTED + 4) * day),
      cutoffAt: at((RUNS_LISTED + 4) * day - 60 * MINUTE),
    });
    expect((await listStoreRuns(storeId)).map((run) => run.id)).toContain(live.runId);
  });
  it('a run moved while checkout waited for it refuses the terms read before, and answers with the new ones', async () => {
    await setFlag(true);
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const before = await api()
      .post('/api/checkout/quote')
      .set(auth(customer1.token))
      .send({ storeId, items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }] });
    const real = supabaseAdmin.rpc.bind(supabaseAdmin);
    // Staff move the run (an earlier cutoff) after the API priced the cart, before create_checkout locks the run.
    const spy = vi.spyOn(supabaseAdmin, 'rpc').mockImplementation(((fn: string, args: object) => {
      if (fn !== 'create_checkout') return real(fn as 'create_checkout', args as never);
      const moved = supabaseAdmin
        .from('order_window_runs')
        .update({ cutoff_at: at(30 * MINUTE).toISOString() })
        .eq('id', runId)
        .throwOnError();
      return {
        throwOnError: async () => (
          await moved,
          real('create_checkout', args as never).throwOnError()
        ),
      };
    }) as unknown as typeof supabaseAdmin.rpc);
    try {
      const res = await placePaidOrder(auth(customer1.token), {
        storeId,
        items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
      });
      expectError(res, 409, 'POLICY_CHANGED');
      expect(res.body.error.details.summary).toMatch(/^Free to cancel until /);
      expect(res.body.error.details.summary).not.toBe(before.body.quote.cancellationPolicy.summary);
    } finally {
      spy.mockRestore();
    }
    const { data: held } = await supabaseAdmin
      .from('orders')
      .select('id')
      .eq('window_run_id', runId)
      .throwOnError();
    expect(held).toEqual([]);
  });

  it('the close sweep looks again for a checkout still paying once it holds the run', async () => {
    // A checkout that commits between the sweep's scan and its lock on the run is invisible to the scan's snapshot;
    // only a read after the lock sees it. The race lives inside one statement, so the definition is what is checked.
    const sql = readFileSync(
      join(__dirname, '../../supabase/migrations/20261225080100_order_window_batch.sql'),
      'utf8',
    );
    expect(sql).toMatch(/ {2}loop\n(?: {4}--[^\n]*\n)* {4}continue when exists \(/);
  });
});
