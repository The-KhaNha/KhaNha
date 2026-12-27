import { ADMIN_STORE_PAGE, type AdminStoreListQuery } from '../schemas/admin.schema';
import type { RequestContext } from '../types/auth';
import type {
  AdminStoreDto,
  AdminStorePageDto,
  AdminStoreViewDto,
  PublishMissing,
} from '../types/api';
import { AppError, notFound } from '../utils/errors';
import {
  toAdminStoreDto,
  toAdminViewOrderDto,
  toManagedMenuItemDto,
  toManagedStoreDto,
} from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { invalidate } from '../utils/cache';
import { invalidateStoreEta } from './eta.service';
import { listManagedItems } from './menu.service';
import { listStoreOrders } from './order.service';
import { getStore, invalidateStore } from './store.service';

// Stores for platform admins (P7.4, plans/P7_INSIGHTS_AND_ENGAGEMENT.md PR 19): the list, suspend / restore / archive,
// and the read-only support view (D8). Every route is behind requireAdmin; nothing here is cached.

const ADMIN_STORE_SELECT =
  'id, name, slug, status, status_reason, status_changed_at, brand:brands!stores_brand_id_fkey!inner(id, name)';

const missingFor = async (storeId: string): Promise<PublishMissing[]> => {
  const { data } = await supabaseAdmin
    .rpc('store_publish_missing', { p_store_id: storeId })
    .throwOnError();
  return (data ?? []) as PublishMissing[];
};

/** One page of branches by name (templates left out), each with its brand and go-live checklist. */
export async function listAdminStores(query: AdminStoreListQuery): Promise<AdminStorePageDto> {
  const offset = query.cursor ?? 0;
  // ponytail: an offset cursor, so a store created mid-walk can shift a row between pages; keyset on (name, id) when
  // the list outgrows a few pages.
  let select = supabaseAdmin
    .from('stores')
    .select(ADMIN_STORE_SELECT)
    .eq('is_template', false)
    .order('name')
    .order('id')
    // One past the page tells whether another exists.
    .range(offset, offset + ADMIN_STORE_PAGE);
  if (query.status) select = select.eq('status', query.status);
  const { data } = await select.throwOnError();
  const rows = data.slice(0, ADMIN_STORE_PAGE);
  // ponytail: one store_publish_missing call per row (at most a page); a set-returning variant if the page grows.
  const missing = await Promise.all(rows.map((row) => missingFor(row.id)));
  return {
    stores: rows.map((row, i) => toAdminStoreDto(row, missing[i] ?? [])),
    nextCursor: data.length > ADMIN_STORE_PAGE ? offset + ADMIN_STORE_PAGE : null,
  };
}

/** Every public read a store's status shows in. The slug's id and the ETA are status-blind, but go too: no stale copy. */
function invalidatePublicReads(storeId: string, slug: string): void {
  invalidateStore(storeId);
  invalidate(`store_ref:${slug}`);
  invalidateStoreEta(storeId);
}

/**
 * Suspends (SUSPENDED), restores (ACTIVE) or archives (ARCHIVED) a branch through set_store_status, with the admin's
 * reason. A repeat changes nothing and answers the store as it is; a move the store cannot make is 409
 * INVALID_STATUS_TRANSITION (archived is final); a template or an unknown store is 404.
 */
export async function changeStoreStatus(
  storeId: string,
  status: 'SUSPENDED' | 'ACTIVE' | 'ARCHIVED',
  reason: string,
  ctx: RequestContext,
): Promise<{ store: AdminStoreDto; changed: boolean }> {
  // Cache keys are lower-case (resolveStoreRef), and the route keeps the caller's casing.
  const id = storeId.toLowerCase();
  // The slug is read before the write, so no read that can fail stands between the commit and the eviction.
  const { data: target } = await supabaseAdmin
    .from('stores')
    .select('slug')
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  if (!target) throw notFound('Store not found.');
  let changed: boolean;
  try {
    const { data } = await supabaseAdmin
      .rpc('set_store_status', {
        p_store_id: id,
        p_status: status,
        p_reason: reason,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    changed = data;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Store not found.');
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION'))
      // Archiving never lands here: every status but ARCHIVED may archive, and ARCHIVED again is a repeat.
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        status === 'ACTIVE'
          ? 'Only a suspended store can be restored. An archived store stays archived.'
          : 'Only a live store can be suspended.',
      );
    // The write may have committed before its answer was lost: evict before rethrowing.
    invalidatePublicReads(id, target.slug);
    throw err;
  }
  // A repeat evicts too: a retry repairs an invalidation an earlier call missed.
  invalidatePublicReads(id, target.slug);
  const { data: row } = await supabaseAdmin
    .from('stores')
    .select(ADMIN_STORE_SELECT)
    .eq('id', id)
    .single()
    .throwOnError();
  return { store: toAdminStoreDto(row, await missingFor(id)), changed };
}

/**
 * An admin's support view (D8): the store, its menu and its board, read-only and without the customer's number. The
 * open is audited first (record_store_view, which is also the 404 for a template or an unknown store), so no view is
 * served without its row.
 */
export async function getStoreView(
  storeId: string,
  ctx: RequestContext,
): Promise<AdminStoreViewDto> {
  try {
    await supabaseAdmin
      .rpc('record_store_view', {
        p_store_id: storeId,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Store not found.');
    throw err;
  }
  const [store, items, orders] = await Promise.all([
    getStore(storeId),
    listManagedItems(storeId),
    listStoreOrders([storeId]),
  ]);
  return {
    store: toManagedStoreDto(store),
    brand: store.brand,
    menu: items.filter((item) => item.archived_at === null).map(toManagedMenuItemDto),
    board: orders.map(toAdminViewOrderDto),
  };
}
