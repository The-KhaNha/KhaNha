import type {
  ChangeOrderWindowRunInput,
  SaveOrderWindowInput,
} from '../schemas/orderWindow.schema';
import { COOKED_STATUSES } from '../domain/orderMachine';
import type { PreorderWindow } from '../domain/preorder';
import { ORDER_WINDOW_LIMITS } from '../schemas/limits';
import type { RequestContext } from '../types/auth';
import type { OrderWindowDto } from '../types/api';
import { modifierChoiceRequired, notFound, pickupOver, validationError } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { toOrderWindowDto } from '../utils/insightSerializers';
import { invalidateMenus } from './menu.service';
import { PostgrestError } from '@supabase/supabase-js';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';

/** A pre-order as SELECT reads it; times are Postgres's (HH:MM:SS), instants ISO. */
export interface OrderWindowRow {
  id: string;
  name: string;
  repeat_weekdays: number[];
  once_on: string | null;
  opens_days_before: number;
  opens_at: string | null;
  cutoff_days_before: number;
  cutoff_at: string;
  pickup_from: string;
  pickup_until: string;
  max_orders: number | null;
  allow_modifiers: boolean;
  allow_notes: boolean;
  order_window_items: {
    menu_item_id: string;
    max_qty: number | null;
    fixed_modifier_option_ids: string[];
  }[];
  order_window_runs: {
    id: string;
    pickup_on: string;
    opens_at: string;
    cutoff_at: string;
    pickup_from: string;
    pickup_until: string;
    skipped: boolean;
    changed_at: string | null;
    orders: { count: number }[];
  }[];
  /** Its runs' days and times are shown to managers in the store's own clock. */
  stores: { timezone: string };
}

/** The runs a manager sees under each pre-order: the next ones whose pickup is not over. */
const RUNS_SHOWN = 4;

const SELECT =
  'id, name, repeat_weekdays, once_on, opens_days_before, opens_at, cutoff_days_before, cutoff_at, pickup_from, ' +
  'pickup_until, max_orders, allow_modifiers, allow_notes, stores (timezone), ' +
  'order_window_items (menu_item_id, max_qty, fixed_modifier_option_ids), ' +
  'order_window_runs (id, pickup_on, opens_at, cutoff_at, pickup_from, pickup_until, skipped, changed_at, orders (count))';

function query(storeId: string) {
  return (
    supabaseAdmin
      .from('order_windows')
      .select(SELECT)
      .eq('store_id', storeId)
      .is('deleted_at', null)
      .gt('order_window_runs.pickup_until', new Date().toISOString())
      // The Manage count is the orders the run will cook: an abandoned checkout or a cancelled order is not one.
      .in('order_window_runs.orders.status', COOKED_STATUSES)
      .order('pickup_from', { referencedTable: 'order_window_runs' })
      .limit(RUNS_SHOWN, { referencedTable: 'order_window_runs' })
  );
}

/** A store's live pre-orders, oldest first, each with its items and next runs. */
export async function listOrderWindows(storeId: string): Promise<OrderWindowDto[]> {
  const { data } = await query(storeId)
    .order('created_at')
    .limit(ORDER_WINDOW_LIMITS.perStore)
    .overrideTypes<OrderWindowRow[], { merge: false }>()
    .throwOnError();
  return data.map(toOrderWindowDto);
}

/** One of this store's live pre-orders; another store's, a deleted one or an unknown id is 404. */
export async function getOrderWindow(storeId: string, windowId: string): Promise<OrderWindowDto> {
  if (!isUuid(windowId)) throw notFound('Pre-order not found.');
  const { data } = await query(storeId)
    .eq('id', windowId)
    .overrideTypes<OrderWindowRow[], { merge: false }>()
    .throwOnError();
  const row = data[0];
  if (!row) throw notFound('Pre-order not found.');
  return toOrderWindowDto(row);
}

const LIVE_SELECT = `id, name, max_orders, allow_modifiers, allow_notes,
  order_window_items (menu_item_id, max_qty, fixed_modifier_option_ids),
  order_window_runs (id, opens_at, cutoff_at, pickup_from, pickup_until)`;

/**
 * A store's live pre-orders with their items and their runs still before the cutoff at `now` (skipped ones left out),
 * for checkout and the public menu (domain/preorder.ts). Uncached: the menu that reads it is cached as a whole.
 */
export async function loadPreorders(storeId: string, now: Date): Promise<PreorderWindow[]> {
  const { data } = await supabaseAdmin
    .from('order_windows')
    .select(LIVE_SELECT)
    .eq('store_id', storeId)
    .is('deleted_at', null)
    .eq('order_window_runs.skipped', false)
    .gt('order_window_runs.cutoff_at', now.toISOString())
    .order('pickup_from', { referencedTable: 'order_window_runs' })
    .limit(ORDER_WINDOW_LIMITS.perStore)
    .throwOnError();
  return data.map((w) => ({
    id: w.id,
    name: w.name,
    maxOrders: w.max_orders,
    allowModifiers: w.allow_modifiers,
    allowNotes: w.allow_notes,
    items: new Map(
      w.order_window_items.map((i) => [
        i.menu_item_id,
        { maxQty: i.max_qty, fixedOptionIds: i.fixed_modifier_option_ids },
      ]),
    ),
    runs: w.order_window_runs.map((r) => ({
      id: r.id,
      opensAt: new Date(r.opens_at),
      cutoffAt: new Date(r.cutoff_at),
      pickupFrom: new Date(r.pickup_from),
      pickupUntil: new Date(r.pickup_until),
    })),
  }));
}

/** The database's refusals, as the API's errors; anything else is rethrown. */
function mapped(err: unknown): unknown {
  if (raisedByDatabase(err, 'NOT_FOUND')) return notFound('Pre-order not found.');
  if (raisedByDatabase(err, 'ORDER_WINDOW_LIMIT'))
    return validationError(
      `A store can have at most ${ORDER_WINDOW_LIMITS.perStore} pre-orders. Delete one first.`,
    );
  if (raisedByDatabase(err, 'ITEM_NOT_FOUND'))
    return validationError('An item is not on this store’s menu any more.', 'items');
  if (raisedByDatabase(err, 'MODIFIER_NOT_FOUND'))
    return validationError('A fixed choice is not one of its item’s options.', 'items');
  if (raisedByDatabase(err, 'MODIFIER_CHOICE_REQUIRED')) return modifierChoiceRequired();
  if (raisedByDatabase(err, 'VALIDATION_ERROR'))
    return validationError(
      'Orders must open before they close, close by pickup, and the pickup must still be ahead.',
    );
  // The function checks first; two moves onto one day at once meet the unique index instead (23505), the same refusal.
  if (
    raisedByDatabase(err, 'ORDER_WINDOW_RUN_EXISTS') ||
    (err instanceof PostgrestError && err.code === '23505')
  )
    return validationError('This pre-order already has a pickup on that day.', 'pickupOn');
  if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION')) return pickupOver();
  if (raisedByDatabase(err, 'ORDER_WINDOW_RUN_READY'))
    return validationError(
      'Some orders for this pickup are ready. Hand them over before skipping it.',
    );
  return err;
}

/** Creates a pre-order (`windowId` null) or replaces one, through save_order_window; answers with it as saved. */
export async function saveOrderWindow(
  storeId: string,
  windowId: string | null,
  input: SaveOrderWindowInput,
  ctx: RequestContext,
): Promise<OrderWindowDto> {
  if (windowId !== null && !isUuid(windowId)) throw notFound('Pre-order not found.');
  const { items, ...window } = input;
  let id: string;
  try {
    const { data } = await supabaseAdmin
      .rpc('save_order_window', {
        p_store_id: storeId,
        // Typed `string` by the generator; a null creates one.
        p_window_id: windowId as string,
        p_window: window,
        p_items: items,
        p_max_windows: ORDER_WINDOW_LIMITS.perStore,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    id = data;
  } catch (err) {
    throw mapped(err);
  }
  // The menu's banner shows open runs (P7-B.4).
  invalidateMenus(storeId);
  return getOrderWindow(storeId, id);
}

/** Ends a pre-order; runs that already have orders stay. A repeat is a no-op. */
export async function deleteOrderWindow(
  storeId: string,
  windowId: string,
  ctx: RequestContext,
): Promise<void> {
  if (!isUuid(windowId)) throw notFound('Pre-order not found.');
  try {
    await supabaseAdmin
      .rpc('delete_order_window', {
        p_store_id: storeId,
        p_window_id: windowId,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
  } catch (err) {
    throw mapped(err);
  }
  // The menu's banner shows open runs (P7-B.4).
  invalidateMenus(storeId);
}

/** "Change this one" or "Skip" on one run; answers with its pre-order. A repeat changes nothing. */
export async function changeOrderWindowRun(
  storeId: string,
  windowId: string,
  runId: string,
  input: ChangeOrderWindowRunInput,
  ctx: RequestContext,
): Promise<OrderWindowDto> {
  if (!isUuid(windowId) || !isUuid(runId)) throw notFound('Pre-order not found.');
  try {
    await supabaseAdmin
      .rpc('change_order_window_run', {
        p_store_id: storeId,
        p_window_id: windowId,
        p_run_id: runId,
        p_change: input,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
  } catch (err) {
    throw mapped(err);
  }
  // The menu's banner shows open runs (P7-B.4).
  invalidateMenus(storeId);
  return getOrderWindow(storeId, windowId);
}
