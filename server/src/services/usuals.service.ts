import type { Role } from '../types/enums';
import { supabaseAdmin } from '../utils/supabase';
import { isEnabled } from './flags.service';

/** Most items the rail shows (docs/CONFIGURATION.md, platform constant). */
export const USUALS_MAX = 6;

/**
 * The caller's usual items at a store (user_top_items). One person's, so never through cached(). None while the
 * `usuals` flag is off.
 */
export async function listUsuals(userId: string, role: Role, storeId: string) {
  if (!(await isEnabled('usuals', { userId, role, storeId }))) return [];
  const { data } = await supabaseAdmin
    .rpc('user_top_items', { p_user_id: userId, p_store_id: storeId, p_limit: USUALS_MAX })
    .throwOnError();
  return data;
}
