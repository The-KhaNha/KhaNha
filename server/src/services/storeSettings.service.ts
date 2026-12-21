import type { RequestContext } from '../types/auth';
import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import { notFound, validationError } from '../utils/errors';
import type { StoreSettings } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';
import type { UpdateStoreSettingsInput } from '../schemas/storeSettings.schema';
import { invalidateStoreEta } from './eta.service';
import { invalidateMenus } from './menu.service';

/** The settings columns: what the endpoint returns, and what the audit trigger must watch (store-settings.test.ts). */
export const SETTINGS_SELECT =
  'max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close, staff_can_edit_stock, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders, eta_queue_minutes, eta_buffer_minutes, eta_max_minutes, prep_group_minutes, banner_auto_off, acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes, whatsapp_inbox_enabled';

/**
 * One store's settings (columns of its `stores` row), cached under `store_settings:<id>`. Read for the staff list and
 * the settings endpoint; the menu and the order path read the store row they already hold. updateStoreSettings
 * drops this key and the row's.
 */
export function getStoreSettings(storeId: string): Promise<StoreSettings> {
  return cached(`store_settings:${storeId}`, PUBLIC_READ_TTL_MS, async () => {
    const { data } = await supabaseAdmin
      .from('stores')
      .select(SETTINGS_SELECT)
      .eq('id', storeId)
      .maybeSingle()
      .throwOnError();
    if (!data) throw notFound('Store not found.');
    return data;
  });
}

export async function updateStoreSettings(
  storeId: string,
  input: UpdateStoreSettingsInput,
  ctx: RequestContext,
): Promise<StoreSettings> {
  // Undefined fields are left out of the JSON body, so only the settings sent change.
  const update: Partial<StoreSettings> = {
    max_quantity_per_item: input.maxQuantityPerItem,
    low_stock_threshold: input.lowStockThreshold,
    staff_order_list_limit: input.staffOrderListLimit,
    last_order_minutes_before_close: input.lastOrderMinutesBeforeClose,
    staff_can_edit_stock: input.staffCanEditStock,
    eta_base_minutes: input.etaBaseMinutes,
    eta_extra_item_minutes: input.etaExtraItemMinutes,
    eta_parallel_orders: input.etaParallelOrders,
    eta_queue_minutes: input.etaQueueMinutes,
    eta_buffer_minutes: input.etaBufferMinutes,
    eta_max_minutes: input.etaMaxMinutes,
    prep_group_minutes: input.prepGroupMinutes,
    whatsapp_inbox_enabled: input.whatsappInboxEnabled,
    banner_auto_off: input.bannerAutoOff,
    acceptance_mode: input.acceptanceMode,
    acceptance_timeout_seconds: input.acceptanceTimeoutSeconds,
    sla_buffer_minutes: input.slaBufferMinutes,
  };
  if (input.etaBaseMinutes !== undefined || input.etaMaxMinutes !== undefined)
    await refuseMaxBelowBase(storeId, input.etaBaseMinutes, input.etaMaxMinutes);
  const { data } = await supabaseAdmin
    .from('stores')
    .update(update)
    .eq('id', storeId)
    .select(SETTINGS_SELECT)
    .single()
    // The audit trigger reads who and which request from these (audit_row_change).
    .setHeader('x-actor', JSON.stringify(ctx.actor))
    .setHeader('x-request-id', ctx.requestId)
    .throwOnError();
  // An inbox switched off is read by no one: its chats go back to the bot, as "Hand back to the bot" does.
  if (input.whatsappInboxEnabled === false)
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ mode: 'BOT', state: {}, order_id: null })
      .eq('store_id', storeId)
      .eq('mode', 'STAFF')
      .throwOnError();
  invalidate(`store_settings:${storeId}`);
  // The store row (`store:<id>`, `store`) carries the settings too, and the menu reads its rules off it.
  invalidate(`store:${storeId}`);
  invalidateMenus(storeId);
  invalidateStoreEta(storeId);
  return data;
}

/**
 * The database's `etaMaxMinutes >= etaBaseMinutes`, answered as the field's error: the one sent is checked against the
 * other's stored value (uncached, as a write reads). A race with another edit still meets the CHECK.
 */
async function refuseMaxBelowBase(storeId: string, base?: number, max?: number) {
  const { data } = await supabaseAdmin
    .from('stores')
    .select('eta_base_minutes, eta_max_minutes')
    .eq('id', storeId)
    .single()
    .throwOnError();
  const newBase = base ?? data.eta_base_minutes;
  const newMax = max ?? data.eta_max_minutes;
  if (newMax >= newBase) return;
  throw max === undefined
    ? validationError(
        `One order takes must be at most the longest wait (${newMax} min).`,
        'etaBaseMinutes',
      )
    : validationError(
        `Longest wait must be at least one order's time (${newBase} min).`,
        'etaMaxMinutes',
      );
}
