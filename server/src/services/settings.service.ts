import type { RequestContext } from '../types/auth';
import type { Tables, TablesUpdate } from '../types/database';
import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import { supabaseAdmin } from '../utils/supabase';
import type { UpdateSettingsInput } from '../schemas/admin.schema';

type SiteSettings = Tables<'site_settings'>;
type SettingsUpdate = TablesUpdate<'site_settings'>;

// API field → column. Only the fields the admin sent go into the update.
const COLUMN: { [K in keyof UpdateSettingsInput]-?: keyof SettingsUpdate } = {
  customerOrderHistoryLimit: 'customer_order_history_limit',
  maxLinesPerOrder: 'max_lines_per_order',
  orderPollMs: 'order_poll_ms',
  ordersPollMs: 'orders_poll_ms',
  staffBoardPollMs: 'staff_board_poll_ms',
  clientErrorSamplePercent: 'client_error_sample_percent',
  maxCancellationFeePercent: 'max_cancellation_fee_percent',
  standardCancelMinutes: 'standard_cancel_minutes',
  holdTtlSeconds: 'hold_ttl_seconds',
  defaultCommissionBps: 'default_commission_bps',
  complaintWindowHours: 'complaint_window_hours',
  reviewWindowDays: 'review_window_days',
  ratingMinCount: 'rating_min_count',
  ratingPriorMean: 'rating_prior_mean',
  ratingPriorWeight: 'rating_prior_weight',
  complaintReviewLimit: 'complaint_review_limit',
  orderWindowHorizonWeeks: 'order_window_horizon_weeks',
  pickupReminderMinutes: 'pickup_reminder_minutes',
  whatsappMonthlyTemplateCap: 'whatsapp_monthly_template_cap',
  maxPendingCheckouts: 'max_pending_checkouts',
  discoveryRadiusKm: 'discovery_radius_km',
  storeRankWeightDistance: 'store_rank_weight_distance',
  storeRankWeightRating: 'store_rank_weight_rating',
  storeRankWeightPopularity: 'store_rank_weight_popularity',
  maxFavouriteStores: 'max_favourite_stores',
  maxActiveAnnouncements: 'max_active_announcements',
  maxBannerSlides: 'max_banner_slides',
  newItemDays: 'new_item_days',
  trendingWindowMinutes: 'trending_window_minutes',
  trendingMinOrders: 'trending_min_orders',
  usualsMinOrders: 'usuals_min_orders',
  usualsHalfLifeDays: 'usuals_half_life_days',
  grievanceOfficerName: 'grievance_officer_name',
  grievanceOfficerDesignation: 'grievance_officer_designation',
  grievanceOfficerEmail: 'grievance_officer_email',
  grievanceOfficerPhone: 'grievance_officer_phone',
  sellerLegalName: 'seller_legal_name',
  sellerAddress: 'seller_address',
  supportEmail: 'support_email',
  minClientVersion: 'min_client_version',
};

function toColumns(input: UpdateSettingsInput): SettingsUpdate {
  const update: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(COLUMN)) {
    const value = input[field as keyof UpdateSettingsInput];
    if (value !== undefined) update[column] = value;
  }
  return update as SettingsUpdate;
}

/**
 * The single site_settings row. Read on every order list, so it goes through the read cache; the admin's update
 * drops the cache, so a change applies on the next request (other API instances within PUBLIC_READ_TTL_MS).
 */
export function getSettings(): Promise<SiteSettings> {
  return cached('site_settings', PUBLIC_READ_TTL_MS, async () => {
    const { data } = await supabaseAdmin.from('site_settings').select().single().throwOnError();
    return data;
  });
}

export async function updateSettings(
  input: UpdateSettingsInput,
  ctx: RequestContext,
): Promise<SiteSettings> {
  const { data } = await supabaseAdmin
    .from('site_settings')
    .update({ ...toColumns(input), updated_by: ctx.actor.id })
    .eq('id', true)
    .select()
    .single()
    // The audit trigger reads who and which request from these (the migration's audit_row_change explains why).
    .setHeader('x-actor', JSON.stringify(ctx.actor))
    .setHeader('x-request-id', ctx.requestId)
    .throwOnError();
  // Everything, not just site_settings: cached store and menu payloads carry values derived from these (the
  // cancellation policy's refunds under max_cancellation_fee_percent and its free minutes). Settings change rarely.
  invalidate();
  return data;
}
