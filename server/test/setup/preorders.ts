// Pre-order fixtures (P7-B.5): a window with one run at exact instants, create_checkout called as the API calls it, and
// the reset after each test. Local only: the tests that use them move money and stock.
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../../src/utils/supabase';
import { invalidate } from '../../src/utils/cache';
import { SEED_CHECKOUT_ARGS } from './payments';
import { customer1, menuItem, storeId } from './orders';
import { resolveTestTarget } from './target';

export const MINUTE = 60_000;
export const at = (offsetMs: number) => new Date(Date.now() + offsetMs);

export interface WindowOptions {
  items: { name: string; maxQty?: number; fixed?: string[] }[];
  maxOrders?: number;
  allowModifiers?: boolean;
  allowNotes?: boolean;
  opensAt?: Date;
  cutoffAt?: Date;
  pickupFrom?: Date;
  pickupUntil?: Date;
}

const windowIds: string[] = [];

/**
 * A pre-order with one run at exact instants (default: open now, cutoff in an hour, pickup in two). Its own `once_on` is
 * in the past, so the nightly fill never adds a run to it.
 */
export async function preorder(options: WindowOptions) {
  const { data: window } = await supabaseAdmin
    .from('order_windows')
    .insert({
      store_id: storeId,
      name: `Ramen night ${windowIds.length + 1}`,
      once_on: '2020-01-01',
      cutoff_at: '17:00',
      pickup_from: '19:30',
      pickup_until: '20:30',
      max_orders: options.maxOrders ?? null,
      allow_modifiers: options.allowModifiers ?? false,
      allow_notes: options.allowNotes ?? false,
    })
    .select('id')
    .single()
    .throwOnError();
  windowIds.push(window.id);
  await supabaseAdmin
    .from('order_window_items')
    .insert(
      options.items.map((item) => ({
        window_id: window.id,
        menu_item_id: menuItem(item.name).id,
        max_qty: item.maxQty ?? null,
        fixed_modifier_option_ids: item.fixed ?? [],
      })),
    )
    .throwOnError();
  const pickupFrom = options.pickupFrom ?? at(120 * MINUTE);
  const { data: run } = await supabaseAdmin
    .from('order_window_runs')
    .insert({
      window_id: window.id,
      store_id: storeId,
      occurrence_on: '2020-01-01',
      pickup_on: pickupFrom.toISOString().slice(0, 10),
      opens_at: (options.opensAt ?? at(-60 * MINUTE)).toISOString(),
      cutoff_at: (options.cutoffAt ?? at(60 * MINUTE)).toISOString(),
      pickup_from: pickupFrom.toISOString(),
      pickup_until: (
        options.pickupUntil ?? new Date(pickupFrom.getTime() + 60 * MINUTE)
      ).toISOString(),
    })
    .select('id, cutoff_at, pickup_from, pickup_until')
    .single()
    .throwOnError();
  invalidate(`menu:${storeId}`);
  return { windowId: window.id, runId: run.id, cutoffAt: new Date(run.cutoff_at), run };
}

export const line = (name: string, quantity = 1, extra: Record<string, unknown> = {}) => ({
  menu_item_id: menuItem(name).id,
  name,
  quantity,
  unit_price_paise: menuItem(name).price * 100,
  modifier_option_ids: [],
  ...extra,
});

/** create_checkout straight, as the API calls it, with the run and the clock chosen by the test. */
export function checkoutRpc(
  lines: ReturnType<typeof line>[],
  options: {
    runId?: string;
    now?: Date;
    note?: string;
    preordersOn?: boolean;
    modifiersOn?: boolean;
    userId?: string;
  } = {},
) {
  return supabaseAdmin.rpc('create_checkout', {
    p_user_id: options.userId ?? customer1.id,
    p_store_id: storeId,
    p_customer_name: 'Ann',
    p_lines: lines,
    ...SEED_CHECKOUT_ARGS,
    ...(options.note !== undefined && { p_note: options.note }),
    ...(options.runId !== undefined && { p_window_run_id: options.runId }),
    ...(options.now !== undefined && { p_now: options.now.toISOString() }),
    ...(options.preordersOn !== undefined && { p_preorders_on: options.preordersOn }),
    ...(options.modifiersOn !== undefined && { p_modifiers_enabled: options.modifiersOn }),
  });
}

/** The order_windows flag, on or off, with the flag cache dropped. */
export const setFlag = async (enabled: boolean) => {
  await supabaseAdmin
    .from('feature_flags')
    .update({ enabled })
    .eq('key', 'order_windows')
    .throwOnError();
  invalidate('feature_flags');
};

/** After each test: the orders, then the windows with their runs, the store and the flag as the seed has them. */
export async function resetPreorders(): Promise<void> {
  if (resolveTestTarget() !== 'local') return;
  // Orders name their run (no cascade): they go first, then the windows with their runs.
  await supabaseAdmin.rpc('reset_demo_orders').throwOnError();
  if (windowIds.length)
    await supabaseAdmin.from('order_windows').delete().in('id', windowIds).throwOnError();
  windowIds.length = 0;
  await supabaseAdmin
    .from('stores')
    .update({ is_open: true, allow_order_notes: true, acceptance_mode: 'LIMITED_ITEMS' })
    .eq('id', storeId)
    .throwOnError();
  // On since PR 14b's migration (order_windows goes on with the customer's cancel).
  await setFlag(true);
  invalidate();
}

/** A pre-order checkout with a payment attached, then abandoned (its hold let go); `pay` lands that payment late. */
export async function abandonedAfterPaying(runId: string, quantity: number) {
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
