// P7-B.5: pre-order edges the other suites leave: checkout naming a real run that stopped taking orders, a run id sent
// while the flag is off, and a deleted pre-order in the board's lane. Destructive (local only): it places orders.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { activePolicyVersion, placePaidOrder, payAtRpc } from '../setup/payments';
import { auth, customer1, menuItem, staff, storeId, useOrdersFixture } from '../setup/orders';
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
afterAll(() => setFlag(false));

const body = (windowRunId: string) => ({
  storeId,
  windowRunId,
  items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
});

describe('checkout naming a run that stopped taking orders', () => {
  const past = () =>
    preorder({
      items: [{ name: 'Cold Coffee' }],
      opensAt: at(-60 * MINUTE),
      cutoffAt: at(-MINUTE),
    });
  const skipped = async () => {
    const made = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await supabaseAdmin
      .from('order_window_runs')
      .update({ skipped: true })
      .eq('id', made.runId)
      .throwOnError();
    return made;
  };

  it.each([
    ['past its cutoff', past],
    ['skipped', skipped],
  ])('refuses a quote and a checkout for a run %s, naming it', async (_label, make) => {
    const { runId } = await make();
    for (const res of [
      await api().post('/api/checkout/quote').set(auth(customer1.token)).send(body(runId)),
      await placePaidOrder(auth(customer1.token), body(runId)),
    ]) {
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'ORDER_WINDOW_CLOSED', details: { runId } });
    }
    const { count } = await supabaseAdmin
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('window_run_id', runId)
      .throwOnError();
    expect(count).toBe(0);
  });

  it('with the flag off, ignores the run id and places an ordinary order', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await setFlag(false);
    const res = await placePaidOrder(auth(customer1.token), body(runId));
    expect(res.body.error).toBeUndefined();
    expect(res.status).toBe(201);
    expect(res.body.order.preorder).toBeNull();
  });

  it('replays a checkout whose run id was ignored, after the flag is turned on', async () => {
    const { runId } = await preorder({ items: [{ name: 'Cold Coffee' }] });
    await setFlag(false);
    const sent = {
      ...body(runId),
      idempotencyKey: randomUUID(),
      policyVersion: await activePolicyVersion(storeId),
      customerPhone: '9876543210',
    };
    const send = () => api().post('/api/checkout').set(auth(customer1.token)).send(sent);
    const first = await send();
    expect(first.status).toBe(201);

    await setFlag(true);
    const retry = await send();
    expect(retry.body.error).toBeUndefined();
    expect(retry.status).toBe(201);
    expect(retry.body.order.id).toBe(first.body.order.id);
  });
});

describe('the Pre-orders lane after its pre-order is deleted', () => {
  it('keeps a run with orders to cook and drops one with none', async () => {
    const cooking = await preorder({ items: [{ name: 'Cold Coffee' }] });
    const empty = await preorder({ items: [{ name: 'Espresso' }] });
    const { data: orderId, error } = await checkoutRpc([line('Cold Coffee')], {
      runId: cooking.runId,
    });
    expect(error).toBeNull();
    expect(await payAtRpc(orderId as string)).toBe('PLACED');
    await supabaseAdmin
      .from('order_windows')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', [cooking.windowId, empty.windowId])
      .throwOnError();

    const res = await api().get(`/api/stores/${storeId}/order-window-runs`).set(auth(staff.token));
    expect(res.status).toBe(200);
    const ids = (res.body as { runs: { id: string }[] }).runs.map((r) => r.id);
    expect(ids).toContain(cooking.runId);
    expect(ids).not.toContain(empty.runId);
  });
});
