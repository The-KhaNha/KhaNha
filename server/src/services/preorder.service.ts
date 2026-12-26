import { LISTED_STATUSES } from '../domain/orderMachine';
import { chooseRun, RUNS_LISTED, type PreorderRun, type PreorderWindow } from '../domain/preorder';
import type { QuoteInput } from '../schemas/order.schema';
import type { PrepListDto, StoreRunDto } from '../types/api';
import type { RequestContext } from '../types/auth';
import type { OrderStatus } from '../types/enums';
import {
  batchTooEarly,
  notFound,
  orderWindowClosed,
  orderWindowFull,
  orderWindowMixed,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { invalidateStoreEta } from './eta.service';
import { isEnabled } from './flags.service';
import { invalidateStoreDisplay } from './pickup.service';

// Pre-orders (P7-B.5): which run a cart is for, the places a run has left, and the board's batch (its lane, its prep
// list, "Start batch" and "Batch ready").

/** The pre-order run a cart is for, with its window's rules. */
export interface CartRun {
  window: PreorderWindow;
  run: PreorderRun;
}

/**
 * The pre-order run this cart is for (domain/preorder.ts chooseRun), or null for an ordinary cart. Only while
 * order_windows is on: off, every item sells as an ordinary one, as before pre-orders.
 */
export function cartRun(
  reads: { preordersOn: boolean; windows: PreorderWindow[]; now: Date },
  input: QuoteInput,
  byId: Map<string, { name: string }>,
): CartRun | null {
  if (!reads.preordersOn) return null;
  const choice = chooseRun(
    reads.windows,
    input.items.map((line) => line.menuItemId),
    input.windowRunId,
    reads.now,
  );
  const named = (menuItemId?: string) =>
    menuItemId ? { menuItemId, name: byId.get(menuItemId)?.name } : {};
  switch (choice.kind) {
    case 'ORDINARY':
      return null;
    case 'RUN':
      return { window: choice.window, run: choice.run };
    case 'CLOSED':
      throw orderWindowClosed({ runId: choice.runId, ...named(choice.menuItemId) });
    case 'MIXED':
      throw orderWindowMixed(named(choice.menuItemId));
  }
}

/**
 * create_checkout's pre-order refusals (the run closed, filled up or changed between the checks and the run's lock) as
 * the customer's error; undefined for any other error.
 */
export function preorderPlacementError(err: unknown) {
  for (const [code, refuse] of [
    ['ORDER_WINDOW_CLOSED', orderWindowClosed],
    ['ORDER_WINDOW_MIXED', orderWindowMixed],
    ['ORDER_WINDOW_FULL', orderWindowFull],
  ] as const) {
    const detail = raisedByDatabase(err, code);
    if (detail) {
      const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
      return refuse({
        runId: text(detail.runId),
        menuItemId: text(detail.menuItemId),
        name: text(detail.name),
        available: typeof detail.available === 'number' ? detail.available : undefined,
      });
    }
  }
  return undefined;
}

/**
 * Places taken in each of a store's runs: its orders that still hold one (as create_checkout counts them), and their
 * units per item. Summed in SQL (run_places_taken): one row per run, whatever the number of runs or orders.
 */
export async function runPlacesTaken(
  storeId: string,
  runIds: string[],
): Promise<Map<string, { orders: number; units: Map<string, number> }>> {
  const taken = new Map<string, { orders: number; units: Map<string, number> }>();
  if (runIds.length === 0) return taken;
  const { data } = await supabaseAdmin
    .rpc('run_places_taken', { p_store_id: storeId, p_run_ids: runIds })
    .throwOnError();
  for (const row of data)
    taken.set(row.run_id, {
      orders: row.orders,
      units: new Map(Object.entries(row.units as Record<string, number>)),
    });
  return taken;
}

/** The paid orders a run cooks: listed, and neither cancelled nor rejected. */
const COOKED_STATUSES = LISTED_STATUSES.filter((s) => s !== 'CANCELLED' && s !== 'REJECTED');

/**
 * GET /api/stores/:storeId/order-window-runs: the board's Pre-orders lane. The store's runs that have opened and whose
 * pickup has not ended (open ones and closed ones still being cooked), soonest pickup first, with their order counts.
 * Empty while order_windows is off: no order is a pre-order then.
 */
export async function listStoreRuns(storeId: string, now = new Date()): Promise<StoreRunDto[]> {
  if (!(await isEnabled('order_windows', { storeId }))) return [];
  // Filtered before the limit, in SQL: runs of a deleted pre-order with nothing to cook would otherwise take the
  // lane's places and push a live run with a later pickup off the end.
  const [{ data: live }, { data: kept }] = await Promise.all([
    supabaseAdmin
      .from('order_window_runs')
      .select(
        'id, window_id, pickup_on, cutoff_at, pickup_from, pickup_until, window:order_windows!inner (name, deleted_at)',
      )
      .eq('store_id', storeId)
      .eq('skipped', false)
      .is('window.deleted_at', null)
      .lte('opens_at', now.toISOString())
      .gt('pickup_until', now.toISOString())
      .order('pickup_from')
      .limit(RUNS_LISTED)
      .throwOnError(),
    // A deleted pre-order's run still shows while it has orders to cook.
    supabaseAdmin
      .from('order_window_runs')
      .select(
        'id, window_id, pickup_on, cutoff_at, pickup_from, pickup_until, window:order_windows!inner (name, deleted_at), cooked:orders!inner (id)',
      )
      .eq('store_id', storeId)
      .eq('skipped', false)
      .not('window.deleted_at', 'is', null)
      .in('cooked.status', COOKED_STATUSES)
      .lte('opens_at', now.toISOString())
      .gt('pickup_until', now.toISOString())
      .order('pickup_from')
      .limit(RUNS_LISTED)
      .throwOnError(),
  ]);
  const runs = [...live, ...kept.map(({ cooked: _cooked, ...run }) => run)]
    .sort((a, b) => Date.parse(a.pickup_from) - Date.parse(b.pickup_from))
    .slice(0, RUNS_LISTED);
  if (runs.length === 0) return [];
  const { data: counts } = await supabaseAdmin
    .rpc('run_status_counts', { p_store_id: storeId, p_run_ids: runs.map((run) => run.id) })
    .throwOnError();
  const count = (runId: string, status?: OrderStatus) =>
    counts
      .filter(
        (row) =>
          row.run_id === runId &&
          (COOKED_STATUSES as readonly OrderStatus[]).includes(row.status) &&
          (!status || row.status === status),
      )
      .reduce((sum, row) => sum + row.orders, 0);
  return runs.map((run) => ({
    id: run.id,
    windowId: run.window_id,
    name: run.window.name,
    pickupOn: run.pickup_on,
    cutoffAt: run.cutoff_at,
    pickupFrom: run.pickup_from,
    pickupUntil: run.pickup_until,
    closed: new Date(run.cutoff_at) <= now,
    orders: {
      total: count(run.id),
      placed: count(run.id, 'PLACED'),
      preparing: count(run.id, 'PREPARING'),
      ready: count(run.id, 'READY'),
    },
  }));
}

/** A run of this store's, or 404 (someone else's run is not found, never forbidden). */
async function requireStoreRun(storeId: string, runId: string): Promise<void> {
  if (!isUuid(runId)) throw notFound('Pre-order not found.');
  const { data } = await supabaseAdmin
    .from('order_window_runs')
    .select('id')
    .eq('id', runId)
    .eq('store_id', storeId)
    .maybeSingle()
    .throwOnError();
  if (!data) throw notFound('Pre-order not found.');
}

/**
 * GET …/order-window-runs/:runId/prep-list: what the kitchen cooks for a run, summed over its paid orders: each item's
 * quantity, each option's, and the lines' notes (also grouped, with their orders' tokens). Most cooked first.
 */
export async function getPrepList(storeId: string, runId: string): Promise<PrepListDto> {
  await requireStoreRun(storeId, runId);
  // Summed in SQL (run_prep_list), so a run of thousands of orders is not cut at PostgREST's row cap.
  const [{ data: items }, { count }] = await Promise.all([
    supabaseAdmin
      .rpc('run_prep_list', { p_store_id: storeId, p_run_id: runId, p_statuses: COOKED_STATUSES })
      .throwOnError(),
    supabaseAdmin
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('store_id', storeId)
      .eq('window_run_id', runId)
      .in('status', COOKED_STATUSES)
      .throwOnError(),
  ]);
  const mostFirst = <T extends { quantity: number; name: string }>(a: T, b: T) =>
    b.quantity - a.quantity || a.name.localeCompare(b.name);
  return {
    runId,
    orders: count ?? 0,
    items: items
      .map((item) => ({
        menuItemId: item.menu_item_id,
        name: item.name,
        quantity: item.quantity,
        options: (item.options as PrepListDto['items'][number]['options']).sort(mostFirst),
        notes: item.notes,
        noteGroups: item.note_groups as PrepListDto['items'][number]['noteGroups'],
      }))
      .sort(mostFirst),
  };
}

/**
 * POST …/order-window-runs/:runId/transition: "Start batch" (PREPARING) or "Batch ready" (READY), every order of the
 * run through the single-order move (transition_run_orders). Returns how many moved; 0 for a repeat.
 */
export async function transitionRun(
  storeId: string,
  runId: string,
  nextStatus: 'PREPARING' | 'READY',
  ctx: RequestContext,
): Promise<number> {
  if (!isUuid(runId)) throw notFound('Pre-order not found.');
  let moved: number;
  try {
    ({ data: moved } = await supabaseAdmin
      .rpc('transition_run_orders', {
        p_store_id: storeId,
        p_run_id: runId,
        p_next_status: nextStatus,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError());
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Pre-order not found.');
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION')) throw batchTooEarly();
    throw err;
  }
  // The same caches a single move drops (order.service finishMove): the wait and the counter screen's tokens.
  if (moved > 0) {
    invalidateStoreEta(storeId);
    invalidateStoreDisplay(storeId);
  }
  return moved;
}
