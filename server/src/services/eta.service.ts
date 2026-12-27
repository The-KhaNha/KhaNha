import { estimate } from '../domain/eta';
import type { Tables } from '../types/database';
import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import { supabaseAdmin } from '../utils/supabase';

const ETA_COLUMNS =
  'id, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders, eta_queue_minutes, eta_buffer_minutes, eta_max_minutes';

type EtaStore = Pick<
  Tables<'stores'>,
  | 'id'
  | 'eta_base_minutes'
  | 'eta_extra_item_minutes'
  | 'eta_parallel_orders'
  | 'eta_queue_minutes'
  | 'eta_buffer_minutes'
  | 'eta_max_minutes'
>;

interface EtaMinutes {
  low: number;
  high: number;
}

/**
 * The orders the kitchen has to make before a new one: PLACED and PREPARING (orders_store_id_status_created_at_idx).
 * A pre-order joins the queue only once its run has closed (P7-B.5): before its cutoff it is a batch for later.
 */
async function ordersAhead(storeId: string): Promise<number> {
  const [ordinary, preorders] = await Promise.all([
    supabaseAdmin
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('store_id', storeId)
      .in('status', ['PLACED', 'PREPARING'])
      .is('window_run_id', null)
      .throwOnError(),
    supabaseAdmin
      .from('orders')
      .select('id, window_run:order_window_runs!inner (cutoff_at)', { count: 'exact', head: true })
      .eq('store_id', storeId)
      .in('status', ['PLACED', 'PREPARING'])
      // Past its cutoff, as the board reads it (not the sweep's closed_at a minute later).
      .lte('window_run.cutoff_at', new Date().toISOString())
      .throwOnError(),
  ]);
  return (ordinary.count ?? 0) + (preorders.count ?? 0);
}

/** The estimate for these lines at this store now (uncached: the promise a placed order gets). */
export async function estimateFor(
  store: EtaStore,
  lines: { quantity: number; prepOffset: number }[],
): Promise<EtaMinutes> {
  return estimate({
    base: store.eta_base_minutes,
    extraItem: store.eta_extra_item_minutes,
    parallel: store.eta_parallel_orders,
    perQueued: store.eta_queue_minutes,
    buffer: store.eta_buffer_minutes,
    max: store.eta_max_minutes,
    lines,
    ordersAhead: await ordersAhead(store.id),
  });
}

/**
 * The store's typical wait (one unit of an item with no extra time), for its card and menu: cached under
 * `store_eta:<id>`, dropped by invalidateStoreEta when the API places or moves an order or the settings change. A
 * change made outside the API (none yet moves an order) shows after the TTL.
 *
 * A miss re-reads the settings instead of trusting the caller's `store`: that row may predate a settings save whose
 * invalidation already ran, and the stale wait would then fill this key for a whole TTL.
 */
export function storeEta(store: EtaStore): Promise<EtaMinutes> {
  return cached(`store_eta:${store.id}`, PUBLIC_READ_TTL_MS, async () => {
    const { data } = await supabaseAdmin
      .from('stores')
      .select(ETA_COLUMNS)
      .eq('id', store.id)
      .maybeSingle()
      .throwOnError();
    return estimateFor(data ?? store, [{ quantity: 1, prepOffset: 0 }]);
  });
}

export function invalidateStoreEta(storeId: string): void {
  invalidate(`store_eta:${storeId}`);
}
