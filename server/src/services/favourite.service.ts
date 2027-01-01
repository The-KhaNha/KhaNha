import type { FavouriteStoresDto } from '../types/api';
import { favouritesLimitReached, notFound } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { isEnabled } from './flags.service';

// My restaurants (P12.3). One person's list, so never through cached(); every query is scoped to the caller.

/** The caller's kept stores and the ones to suggest; two empty lists while `discovery` is off. */
export async function listFavouriteStores(userId: string, now?: Date): Promise<FavouriteStoresDto> {
  if (!(await isEnabled('discovery', {}))) return { storeIds: [], suggestedStoreIds: [] };
  const { data } = await supabaseAdmin
    .rpc('favourite_stores_of', { p_user_id: userId, ...(now && { p_now: now.toISOString() }) })
    .single()
    .throwOnError();
  return { storeIds: data.store_ids, suggestedStoreIds: data.suggested_store_ids };
}

/** Keeps a listed store; idempotent. An unlisted store, or `discovery` off, is 404. */
export async function addFavouriteStore(userId: string, storeId: string): Promise<void> {
  if (!isUuid(storeId) || !(await isEnabled('discovery', {}))) throw notFound('Store not found.');
  try {
    await supabaseAdmin
      .rpc('add_favourite_store', { p_user_id: userId, p_store_id: storeId })
      .throwOnError();
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Store not found.');
    const limit = raisedByDatabase(err, 'FAVOURITES_LIMIT_REACHED');
    if (limit) throw favouritesLimitReached(Number(limit.max));
    throw err;
  }
}

/** Drops a store from the list, whatever its status now, and with the flag off too: a person can always tidy it. */
export async function removeFavouriteStore(userId: string, storeId: string): Promise<void> {
  if (!isUuid(storeId)) throw notFound('Store not found.');
  await supabaseAdmin
    .from('favourite_stores')
    .delete()
    .eq('user_id', userId)
    .eq('store_id', storeId)
    .throwOnError();
}
