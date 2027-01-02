import { publicLocation, type PopularityBucket } from '../domain/discovery';
import { answeringNumber, chatUrl } from '../domain/whatsappNumber';
import { env } from './env';
import type { PricingGroup } from '../domain/pricing';
import { mediaStore } from '../integrations/media';
import type { QueryData } from '@supabase/supabase-js';
import { supportedRules } from '../domain/flagRules';
import { flagRulesSchema } from '../schemas/admin.schema';
import type { Json, Tables } from '../types/database';
import type { StoreRole } from '../types/enums';
import { ratingOf, type DayFigures, type Figures } from '../domain/analytics';
import type {
  AdminRefundDto,
  AnalyticsFiguresDto,
  ReconExceptionDto,
  AnnouncementDto,
  AdminAuditEntryDto,
  AuditEntryDto,
  CancellationPolicyDto,
  ComplaintDto,
  FeatureFlagDto,
  HandledComplaintDto,
  AdminBrandDto,
  AdminStoreDto,
  AdminViewOrderDto,
  StagingTeamDto,
  BrandInviteDto,
  InviteDto,
  MemberDto,
  ManagedMenuItemDto,
  ManagedStoreDto,
  MediaUploadDto,
  ModifierGroupDto,
  MenuItemDto,
  NotificationDto,
  OrderCancelDto,
  OrderDetailDto,
  OrderDto,
  OrderItemDto,
  OrderPreorderDto,
  OrderPrepDto,
  PublishMissing,
  OrderTimelineEntryDto,
  SiteSettingsDto,
  StoreDto,
  StatusReason,
  StoreSettingsDto,
  OrderWindowDto,
  OrderWindowRunLocalDto,
  StockMovementDto,
  StoreSummaryDto,
  StoreRatingDto,
  UserDto,
  ReviewDto,
  CostsDto,
  ExpenseDto,
  ManagedReviewDto,
  PublicReviewDto,
  UnitCostDto,
  UsualDto,
} from '../types/api';
import type { ComplaintRow } from '../services/complaint.service';
import type { ExpenseRow, listCosts } from '../services/cost.service';
import type { ReviewListRow, ReviewRow } from '../services/review.service';
import type { OrderWindowRow } from '../services/orderWindow.service';
import { pickupCode, qrPayload } from './pickupCode';
import { paiseToRupeeText, paiseToRupees } from './money';
import { supabaseAdmin } from './supabase';

/**
 * Every order endpoint returns the order with its lines and a minimal store reference.
 * The store's name and each line's photo are snapshots taken at checkout (create_checkout), so a later menu
 * or store edit never rewrites a past order. The store join brings its live slug, and its brand for the access check.
 * Amounts are read in paise and sent in rupees (utils/money.ts).
 * Callers add their filters; lines always come back in cart order.
 */
export function selectOrders() {
  return supabaseAdmin
    .from('orders')
    .select(
      `id, order_number, status, payment_status, total_paise, customer_name, customer_phone, note,
       estimated_ready_at, created_at, updated_at, user_id, store_id, store_name, hold_expires_at, pickup_token,
       acceptance_deadline, status_reason, promised_ready_at, sla_breached_at, ready_at, pickup_deadline,
       window_run_id, pickup_from, pickup_until, pickup_verified_at,
       store:stores!inner (slug, brand_id),
       window_run:order_window_runs (cutoff_at, cancel_until, window:order_windows (name)),
       payment:payments (state, provider, gateway_order_id),
       refunds (amount_paise, state, reason, gateway_refund_id, created_at, processed_at),
       order_items (id, line_number, menu_item_id, name, category, unit_price_paise, base_unit_price_paise, quantity,
         line_total_paise, image_url, requested_modifier_option_ids, note,
         order_item_modifiers (modifier_option_id, group_name, option_name, price_delta_paise, position))`,
    )
    .order('line_number', { referencedTable: 'order_items' })
    .order('created_at', { referencedTable: 'refunds' })
    .order('position', { referencedTable: 'order_items.order_item_modifiers' });
}

export type OrderWithDetails = QueryData<ReturnType<typeof selectOrders>>[number];

type OrderItemRow = OrderWithDetails['order_items'][number];

/** Postgres returns timestamps as "2026-09-25 10:00:00.123+00"-style strings; the API always sends ISO 8601. */
const toIso = (timestamp: string): string => new Date(timestamp).toISOString();

/** A profile with its store memberships and owned brands embedded (auth.service.getProfile). */
export type ProfileWithStanding = Tables<'profiles'> & {
  memberships: {
    role: StoreRole;
    store: { id: string; slug: string; name: string; staff_can_edit_stock: boolean };
  }[];
  brands: { id: string; name: string; slug: string }[];
};

export function toUserDto(profile: ProfileWithStanding): UserDto {
  return {
    id: profile.id,
    name: profile.name,
    email: profile.email,
    emailVerified: profile.email_verified_at !== null,
    phone: profile.phone,
    role: profile.role,
    createdAt: toIso(profile.created_at),
    memberships: profile.memberships.map(({ role, store }) => ({
      storeId: store.id,
      storeSlug: store.slug,
      storeName: store.name,
      role,
      staffCanEditStock: store.staff_can_edit_stock,
    })),
    ownedBrands: profile.brands.map(({ id, name, slug }) => ({ id, name, slug })),
    phoneVerified: profile.phone_verified_at !== null,
    whatsapp: {
      linked: profile.whatsapp_id !== null,
      updates: profile.whatsapp_id !== null && profile.whatsapp_opt_in_at !== null,
    },
  };
}

/** A store's own limits: columns of its `stores` row (storeSettings.service). */
export type StoreSettings = Pick<
  Tables<'stores'>,
  | 'max_quantity_per_item'
  | 'low_stock_threshold'
  | 'staff_order_list_limit'
  | 'last_order_minutes_before_close'
  | 'staff_can_edit_stock'
  | 'eta_base_minutes'
  | 'eta_extra_item_minutes'
  | 'eta_parallel_orders'
  | 'eta_queue_minutes'
  | 'eta_buffer_minutes'
  | 'eta_max_minutes'
  | 'prep_group_minutes'
  | 'whatsapp_inbox_enabled'
  | 'banner_auto_off'
  | 'acceptance_mode'
  | 'acceptance_timeout_seconds'
  | 'sla_buffer_minutes'
  | 'pickup_window_minutes'
  | 'allow_order_notes'
>;

export function toStoreSettingsDto(settings: StoreSettings): StoreSettingsDto {
  return {
    maxQuantityPerItem: settings.max_quantity_per_item,
    lowStockThreshold: settings.low_stock_threshold,
    staffOrderListLimit: settings.staff_order_list_limit,
    lastOrderMinutesBeforeClose: settings.last_order_minutes_before_close,
    staffCanEditStock: settings.staff_can_edit_stock,
    etaBaseMinutes: settings.eta_base_minutes,
    etaExtraItemMinutes: settings.eta_extra_item_minutes,
    etaParallelOrders: settings.eta_parallel_orders,
    etaQueueMinutes: settings.eta_queue_minutes,
    etaBufferMinutes: settings.eta_buffer_minutes,
    etaMaxMinutes: settings.eta_max_minutes,
    prepGroupMinutes: settings.prep_group_minutes,
    whatsappInboxEnabled: settings.whatsapp_inbox_enabled,
    // The column's check holds only these names.
    bannerAutoOff: settings.banner_auto_off as StoreSettingsDto['bannerAutoOff'],
    acceptanceMode: settings.acceptance_mode,
    acceptanceTimeoutSeconds: settings.acceptance_timeout_seconds,
    slaBufferMinutes: settings.sla_buffer_minutes,
    pickupWindowMinutes: settings.pickup_window_minutes,
    allowOrderNotes: settings.allow_order_notes,
  };
}

export function toAnnouncementDto(row: Tables<'announcements'>): AnnouncementDto {
  return {
    id: row.id,
    // The column's check holds only these kinds.
    kind: row.kind as AnnouncementDto['kind'],
    title: row.title,
    body: row.body,
    imageUrl: row.image_url,
    menuItemId: row.menu_item_id,
    position: row.position,
    startsAt: toIso(row.starts_at),
    endsAt: row.ends_at === null ? null : toIso(row.ends_at),
    createdAt: toIso(row.created_at),
  };
}

/** A stock_movements row with its actor embedded (stock.service.listStockMovements). */
export type StockMovementRow = Pick<
  Tables<'stock_movements'>,
  'id' | 'menu_item_id' | 'delta' | 'resulting_quantity' | 'reason' | 'created_at'
> & { actor: Pick<Tables<'profiles'>, 'id' | 'name'> | null };

export function toStockMovementDto(row: StockMovementRow): StockMovementDto {
  return {
    id: row.id,
    menuItemId: row.menu_item_id,
    delta: row.delta,
    resultingQuantity: row.resulting_quantity,
    reason: row.reason,
    actor: row.actor ? { id: row.actor.id, name: row.actor.name } : null,
    createdAt: row.created_at,
  };
}

type MemberRow = Pick<Tables<'store_memberships'>, 'id' | 'role' | 'created_at'> & {
  user: Pick<Tables<'profiles'>, 'id' | 'name' | 'email'>;
};

export function toMemberDto(member: MemberRow): MemberDto {
  return {
    id: member.id,
    userId: member.user.id,
    name: member.user.name,
    email: member.user.email,
    role: member.role,
    joinedAt: toIso(member.created_at),
  };
}

export function toBrandInviteDto(
  invite: Pick<Tables<'brand_invites'>, 'id' | 'email' | 'expires_at' | 'created_at'>,
): BrandInviteDto {
  return {
    id: invite.id,
    email: invite.email,
    expiresAt: toIso(invite.expires_at),
    createdAt: toIso(invite.created_at),
  };
}

/** A brand row with its owner and branch count embedded (adminBrand.service's select), and its open invite. */
export function toAdminBrandDto(
  brand: Pick<Tables<'brands'>, 'id' | 'name' | 'slug' | 'status' | 'created_at'> & {
    owner: AdminBrandDto['owner'];
    branches: { count: number }[];
  },
  invite: Parameters<typeof toBrandInviteDto>[0] | undefined,
): AdminBrandDto {
  return {
    id: brand.id,
    name: brand.name,
    slug: brand.slug,
    status: brand.status,
    createdAt: toIso(brand.created_at),
    branchCount: brand.branches[0]?.count ?? 0,
    owner: brand.owner,
    invite: invite ? toBrandInviteDto(invite) : null,
  };
}

/** A store row with its brand embedded (adminStore.service's select), and what it lacks before it could be published. */
export function toAdminStoreDto(
  store: Pick<
    Tables<'stores'>,
    'id' | 'name' | 'slug' | 'status' | 'status_reason' | 'status_changed_at'
  > & { brand: { id: string; name: string } },
  missing: PublishMissing[],
): AdminStoreDto {
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    brand: { id: store.brand.id, name: store.brand.name },
    status: store.status,
    statusReason: store.status_reason,
    statusChangedAt: store.status_changed_at && toIso(store.status_changed_at),
    missing,
  };
}

/** A board order on an admin's support view (D8): as staff see it, without `hasPhone`. */
export function toAdminViewOrderDto(
  order: OrderWithDetails & { prep: OrderPrepDto | null },
): AdminViewOrderDto {
  const { hasPhone: _hasPhone, ...dto } = toOrderDto(order);
  return { ...dto, prep: order.prep };
}

/** A store row with its brand's name embedded (stagingTeam.service's select). */
export const toStagingStoreDto = (
  store: Pick<Tables<'stores'>, 'id' | 'name'> & { brand: { name: string } },
): StagingTeamDto['stores'][number] => ({
  id: store.id,
  name: store.name,
  brandName: store.brand.name,
});

export function toInviteDto(
  invite: Pick<Tables<'store_invites'>, 'id' | 'email' | 'role' | 'expires_at' | 'created_at'>,
): InviteDto {
  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    expiresAt: toIso(invite.expires_at),
    createdAt: toIso(invite.created_at),
  };
}

export function toSiteSettingsDto(settings: Tables<'site_settings'>): SiteSettingsDto {
  return {
    customerOrderHistoryLimit: settings.customer_order_history_limit,
    maxLinesPerOrder: settings.max_lines_per_order,
    orderPollMs: settings.order_poll_ms,
    ordersPollMs: settings.orders_poll_ms,
    staffBoardPollMs: settings.staff_board_poll_ms,
    clientErrorSamplePercent: settings.client_error_sample_percent,
    maxCancellationFeePercent: settings.max_cancellation_fee_percent,
    standardCancelMinutes: settings.standard_cancel_minutes,
    holdTtlSeconds: settings.hold_ttl_seconds,
    defaultCommissionBps: settings.default_commission_bps,
    complaintWindowHours: settings.complaint_window_hours,
    reviewWindowDays: settings.review_window_days,
    ratingMinCount: settings.rating_min_count,
    ratingPriorMean: settings.rating_prior_mean,
    ratingPriorWeight: settings.rating_prior_weight,
    complaintReviewLimit: settings.complaint_review_limit,
    orderWindowHorizonWeeks: settings.order_window_horizon_weeks,
    pickupReminderMinutes: settings.pickup_reminder_minutes,
    whatsappMonthlyTemplateCap: settings.whatsapp_monthly_template_cap,
    maxPendingCheckouts: settings.max_pending_checkouts,
    discoveryRadiusKm: settings.discovery_radius_km,
    storeRankWeightDistance: settings.store_rank_weight_distance,
    storeRankWeightRating: settings.store_rank_weight_rating,
    storeRankWeightPopularity: settings.store_rank_weight_popularity,
    maxFavouriteStores: settings.max_favourite_stores,
    maxActiveAnnouncements: settings.max_active_announcements,
    maxBannerSlides: settings.max_banner_slides,
    newItemDays: settings.new_item_days,
    trendingWindowMinutes: settings.trending_window_minutes,
    trendingMinOrders: settings.trending_min_orders,
    usualsMinOrders: settings.usuals_min_orders,
    usualsHalfLifeDays: settings.usuals_half_life_days,
    grievanceOfficerName: settings.grievance_officer_name,
    grievanceOfficerDesignation: settings.grievance_officer_designation,
    grievanceOfficerEmail: settings.grievance_officer_email,
    grievanceOfficerPhone: settings.grievance_officer_phone,
    sellerLegalName: settings.seller_legal_name,
    sellerAddress: settings.seller_address,
    supportEmail: settings.support_email,
    minClientVersion: settings.min_client_version,
    updatedAt: settings.updated_at,
  };
}

/** A store with its brand's identity, which is all the public DTO shows of the brand. */
export type StoreWithBrand = Tables<'stores'> & {
  brand: Pick<Tables<'brands'>, 'id' | 'name' | 'slug'>;
  /** The active cancellation policy, as a list of at most one (store.service.ts narrows it). */
  policies: Pick<Tables<'cancellation_policies'>, 'version' | 'template' | 'rules' | 'is_active'>[];
};

/** The open-state fields of a store DTO (services/schedule.service.ts computes them). */
export type OpenFields = Pick<StoreDto, 'isOpen' | 'openState' | 'nextChangeAt' | 'openLabel'>;

export function toStoreDto(
  store: StoreWithBrand,
  open: OpenFields,
  cancellationPolicy: CancellationPolicyDto,
  eta: { low: number; high: number },
  rating: StoreRatingDto | null,
): StoreDto {
  return {
    id: store.id,
    slug: store.slug,
    name: store.name,
    brand: store.brand,
    area: store.area,
    address: store.address_line,
    tagline: store.tagline,
    description: store.description,
    imageUrl: store.image_url,
    ...open,
    ...etaFields(eta),
    pickupWindowMinutes: store.pickup_window_minutes,
    cancellationPolicy,
    whatsapp: whatsappOf(store),
    allowOrderNotes: store.allow_order_notes,
    rating,
  };
}

/**
 * The café's WhatsApp as a customer reaches it (P16): the number it answers on (its own LIVE one, else the shared
 * KhaNha number it is on) and the chat link, which on the shared number names the café. Null when it answers on none.
 */
function whatsappOf(store: Tables<'stores'>): StoreDto['whatsapp'] {
  const platform = {
    id: env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID,
    number: env.WHATSAPP_PLATFORM_NUMBER,
  };
  const answering = answeringNumber(store, platform);
  if (!answering?.number) return null;
  return {
    number: answering.number,
    chatUrl: chatUrl(store, platform) ?? `https://wa.me/${answering.number}`,
    shared: answering.shared,
  };
}

/** The wait as StoreDto carries it; the two old fields carry the same numbers, so an older client shows them too. */
export function etaFields(eta: { low: number; high: number }) {
  return { prepTimeMinMinutes: eta.low, prepTimeMaxMinutes: eta.high, etaMinutes: eta };
}

export function toManagedStoreDto(store: Tables<'stores'>): ManagedStoreDto {
  return {
    id: store.id,
    slug: store.slug,
    name: store.name,
    status: store.status,
    isTemplate: store.is_template,
    area: store.area,
    address: store.address_line,
    contactPhone: store.contact_phone,
    supportWhatsappNumber: store.support_whatsapp_number,
    whatsappNumber: whatsappOf(store)?.number ?? null,
    whatsappChatUrl: whatsappOf(store)?.chatUrl ?? null,
    tagline: store.tagline,
    description: store.description,
    imageUrl: store.image_url,
    createdAt: toIso(store.created_at),
    tags: store.tags,
    location:
      store.latitude === null || store.longitude === null
        ? null
        : { lat: Number(store.latitude), lng: Number(store.longitude) },
  };
}

export function toStoreSummaryDto(
  store: StoreWithBrand,
  open: OpenFields,
  rating: StoreRatingDto | null,
  popularity: PopularityBucket,
): StoreSummaryDto {
  return {
    id: store.id,
    slug: store.slug,
    name: store.name,
    tagline: store.tagline,
    imageUrl: store.image_url,
    area: store.area,
    brand: store.brand,
    ...open,
    rating,
    tags: store.tags,
    location: publicLocation(store.latitude, store.longitude),
    popularity,
  };
}

/** An item can be ordered when it is switched on and, if it tracks stock, has some left. */
export function isPurchasable(
  item: Pick<Tables<'menu_items'>, 'is_available' | 'stock_quantity'>,
): boolean {
  return item.is_available && (item.stock_quantity === null || item.stock_quantity > 0);
}

/** "/media/<key> 400w, /media/<key> 900w" from an item's uploaded-photo variants; null without them. */
function srcSet(variants: Tables<'menu_items'>['image_variants']): string | null {
  if (!Array.isArray(variants) || variants.length === 0) return null;
  const store = mediaStore();
  return (variants as { width: number; key: string }[])
    .map(({ width, key }) => `${store.publicPath(key)} ${width}w`)
    .join(', ');
}

export function toMenuItemDto(item: Tables<'menu_items'>): MenuItemDto {
  return {
    id: item.id,
    category: item.category,
    name: item.name,
    description: item.description,
    price: paiseToRupees(item.price_paise),
    imageUrl: item.image_url,
    imageSrcSet: srcSet(item.image_variants),
    // Filled by the public menu (loadMenu) from the item's groups; empty elsewhere.
    modifierGroupIds: [],
    diet: item.diet,
    isAvailable: isPurchasable(item),
    isPopular: item.is_popular,
    sortOrder: item.sort_order,
    stockQuantity: item.stock_quantity,
    // Filled by the public menu (loadMenu) while order_windows is on.
    preorder: null,
    // Filled by the public menu (loadMenu) from the dish's published thumbs.
    likedPercent: null,
  };
}

export function toUsualDto(row: { menu_item_id: string; order_count: number }): UsualDto {
  return { menuItemId: row.menu_item_id, orderCount: row.order_count };
}

export function toManagedMenuItemDto(item: Tables<'menu_items'>): ManagedMenuItemDto {
  return {
    ...toMenuItemDto(item),
    isEnabled: item.is_available,
    archivedAt: item.archived_at,
    templateItemId: item.template_item_id,
    prepOffsetMinutes: item.prep_offset_minutes,
  };
}

function toOrderItemDto(item: OrderItemRow): OrderItemDto {
  return {
    id: item.id,
    menuItemId: item.menu_item_id,
    name: item.name,
    unitPrice: paiseToRupees(item.unit_price_paise),
    quantity: item.quantity,
    lineTotal: paiseToRupees(item.line_total_paise),
    imageUrl: item.image_url,
    baseUnitPrice:
      item.base_unit_price_paise === null ? null : paiseToRupees(item.base_unit_price_paise),
    modifiers: item.order_item_modifiers.map((m) => ({
      optionId: m.modifier_option_id,
      groupName: m.group_name,
      optionName: m.option_name,
      priceDelta: paiseToRupees(m.price_delta_paise),
    })),
    note: item.note,
  };
}

/**
 * `forOwner`: the caller placed this order at a store that checks pickup codes (`pickup_qr`), so a READY (or EXPIRED)
 * order carries its pickup code (P6.2). Off by default: a staff payload never carries the code, which proves the order
 * is the customer's.
 */
export function toOrderDto(order: OrderWithDetails, forOwner = false): OrderDto {
  return {
    id: order.id,
    orderNumber: order.order_number,
    status: order.status,
    paymentStatus: order.payment_status,
    total: paiseToRupees(order.total_paise),
    customerName: order.customer_name,
    hasPhone: order.customer_phone !== null,
    note: order.note,
    estimatedReadyAt: toIso(order.estimated_ready_at),
    createdAt: toIso(order.created_at),
    updatedAt: toIso(order.updated_at),
    store: { id: order.store_id, name: order.store_name, slug: order.store.slug },
    items: order.order_items.map(toOrderItemDto),
    holdExpiresAt:
      order.status === 'PENDING_PAYMENT' && order.hold_expires_at
        ? toIso(order.hold_expires_at)
        : null,
    acceptanceDeadline:
      order.status === 'AWAITING_ACCEPTANCE' && order.acceptance_deadline
        ? toIso(order.acceptance_deadline)
        : null,
    // Written only by reject_order and cancel_order, which check their reasons against this list.
    statusReason: order.status_reason as StatusReason | null,
    promisedReadyAt: order.promised_ready_at && toIso(order.promised_ready_at),
    slaBreachedAt: order.sla_breached_at && toIso(order.sla_breached_at),
    readyAt: order.ready_at && toIso(order.ready_at),
    pickupDeadline: order.pickup_deadline && toIso(order.pickup_deadline),
    preorder: toOrderPreorderDto(order),
    payment: order.payment && { state: order.payment.state, provider: order.payment.provider },
    refunds: order.refunds.map((refund) => ({
      amountPaise: refund.amount_paise,
      state: refund.state,
      reason: refund.reason,
      reference: refund.gateway_refund_id,
      requestedAt: toIso(refund.created_at),
      processedAt: refund.processed_at && toIso(refund.processed_at),
    })),
    pickup: order.pickup_token ? toPickupDto(order, order.pickup_token, forOwner) : null,
  };
}

/** A pre-order's run and the pickup window copied onto it at checkout (create_checkout); null for an ordinary order. */
function toOrderPreorderDto(order: OrderWithDetails): OrderPreorderDto | null {
  if (!order.window_run_id || !order.pickup_from || !order.pickup_until) return null;
  return {
    runId: order.window_run_id,
    name: order.window_run?.window?.name ?? '',
    pickupFrom: toIso(order.pickup_from),
    pickupUntil: toIso(order.pickup_until),
  };
}

/** The moments an order's timeline shows (P6.4), as `order.<type>` domain events. */
export const TIMELINE_TYPES = [
  'awaiting_acceptance',
  'accepted',
  'rejected',
  'placed',
  'preparing',
  'ready',
  'collected',
  'cancelled',
] as const;

/** One timeline event as read from domain_events, and the first names of the members who caused them. */
export interface OrderTimeline {
  events: { type: string; actor: Json; occurred_at: string }[];
  memberNames: Map<string, string>;
}

/** The user an event's actor names, or null for a job, a webhook or the system. */
export function actorUserId(actor: Json): string | null {
  if (actor === null || typeof actor !== 'object' || Array.isArray(actor)) return null;
  return actor.type === 'USER' && typeof actor.id === 'string' ? actor.id : null;
}

/**
 * One order with its timeline. The owner (`forOwner`) is told `you`, `store` or `system` and never a member's name;
 * the store is told the member's first name, `customer` or `system`.
 */
export function toOrderDetailDto(
  order: OrderWithDetails,
  timeline: OrderTimeline,
  forOwner: boolean,
  /** The owner at a store that checks pickup codes: the pickup code rides along (toOrderDto). */
  showCode = forOwner,
  /** Until when the owner may cancel and for how much (order.service customerCancel); null when they may not. */
  cancel: { until: Date | null; refundPercent: number; refundPaise: number } | null = null,
): OrderDetailDto {
  const by = (actor: Json): string => {
    const id = actorUserId(actor);
    if (id === null) return 'system';
    if (id === order.user_id) return forOwner ? 'you' : 'customer';
    return forOwner ? 'store' : (timeline.memberNames.get(id) ?? 'staff');
  };
  return {
    ...toOrderDto(order, showCode),
    timeline: timeline.events.map((event) => ({
      type: event.type.slice('order.'.length) as OrderTimelineEntryDto['type'],
      at: toIso(event.occurred_at),
      by: by(event.actor),
    })),
    cancel: toOrderCancelDto(cancel),
  };
}

/** The owner's cancel offer (order.service customerCancel), as the order detail and the payment confirm carry it. */
export function toOrderCancelDto(
  cancel: { until: Date | null; refundPercent: number; refundPaise: number } | null,
): OrderCancelDto | null {
  return (
    cancel && {
      until: cancel.until?.toISOString() ?? null,
      refundPercent: cancel.refundPercent,
      refundPaise: cancel.refundPaise,
    }
  );
}

function toPickupDto(order: OrderWithDetails, token: string, forOwner: boolean) {
  const code =
    forOwner && (order.status === 'READY' || order.status === 'EXPIRED')
      ? pickupCode(order.id)
      : null;
  return { token, code, qrPayload: code && qrPayload(order.id, code) };
}

export function toReconExceptionDto(row: Tables<'recon_exceptions'>): ReconExceptionDto {
  return {
    id: row.id,
    kind: row.kind,
    provider: row.provider,
    orderId: row.order_id,
    detail: row.detail as Record<string, unknown>,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    resolutionNote: row.resolution_note,
  };
}

export function toAdminRefundDto(row: Tables<'refunds'>): AdminRefundDto {
  return {
    id: row.id,
    orderId: row.order_id,
    paymentId: row.payment_id,
    amountPaise: row.amount_paise,
    reason: row.reason,
    state: row.state,
    attempts: row.attempts,
    lastError: row.last_error,
    gatewayRefundId: row.gateway_refund_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    processedAt: row.processed_at,
  };
}

export function toAuditEntryDto(entry: Tables<'audit_log'>): AuditEntryDto {
  return {
    id: entry.id,
    occurredAt: toIso(entry.occurred_at),
    actorType: entry.actor_type,
    actorId: entry.actor_id,
    actorRole: entry.actor_role,
    storeId: entry.store_id,
    action: entry.action,
    entityType: entry.entity_type,
    entityId: entry.entity_id,
    // audit_row_change() writes only { column: [old, new] }; the generated type is plain Json.
    changes: entry.changes as AuditEntryDto['changes'],
    reason: entry.reason,
    requestId: entry.request_id,
  };
}

/** The admin's audit row: the store's row plus the actor's name (`names` from audit.service.actorNames, one read per page). */
export function toAdminAuditEntryDto(
  entry: Tables<'audit_log'>,
  names: ReadonlyMap<string, string>,
): AdminAuditEntryDto {
  return {
    ...toAuditEntryDto(entry),
    actorName: (entry.actor_id && names.get(entry.actor_id)) ?? null,
  };
}

/** A notifications row. `data.path` is where a tap leads; nothing else in `data` reaches the client. */
export function toNotificationDto(
  row: Pick<
    Tables<'notifications'>,
    'id' | 'type' | 'title' | 'body' | 'data' | 'created_at' | 'read_at'
  >,
): NotificationDto {
  const { path } = row.data as { path?: unknown };
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    path: typeof path === 'string' ? path : '/',
    read: row.read_at !== null,
    createdAt: toIso(row.created_at),
  };
}

/** A feature_flags row with the admin who last changed it embedded (flags.service). */
export type FeatureFlagRow = Tables<'feature_flags'> & {
  updater: Pick<Tables<'profiles'>, 'name'> | null;
};

export function toFeatureFlagDto(flag: FeatureFlagRow): FeatureFlagDto {
  return {
    key: flag.key,
    description: flag.description,
    enabled: flag.enabled,
    clientVisible: flag.client_visible,
    // Written through flagRulesSchema, but a hand edit may not parse; flags.service.toFlag then evaluates it as off.
    rules: flagRulesSchema.safeParse(flag.rules).data ?? null,
    supportedRules: supportedRules(flag.key),
    updatedAt: toIso(flag.updated_at),
    updatedBy: flag.updated_by,
    updatedByName: flag.updater?.name ?? null,
  };
}

/**
 * A media_uploads row. `publicPath` is the store's (integrations/media): the original is deleted once processed, so a
 * PROCESSED upload is served by its largest variant.
 */
export function toMediaUploadDto(
  row: Tables<'media_uploads'>,
  publicPath: (key: string) => string,
): MediaUploadDto {
  const variants = Array.isArray(row.variants)
    ? (row.variants as { width: number; height: number; key: string }[]).map(
        ({ width, height, key }) => ({ width, height, url: publicPath(key) }),
      )
    : null;
  return {
    id: row.id,
    status: row.status,
    contentType: row.content_type,
    byteSize: row.byte_size,
    url: variants?.at(-1)?.url ?? publicPath(row.original_key),
    variants,
    failure: row.failure,
    createdAt: toIso(row.created_at),
  };
}

/** One modifier group as the menu offers it (P3.2): deltas in whole rupees, like every price at the API. */
export function toModifierGroupDto(group: PricingGroup): ModifierGroupDto {
  return {
    id: group.id,
    name: group.name,
    minSelect: group.minSelect,
    maxSelect: group.maxSelect,
    options: group.options.map((o) => ({
      id: o.id,
      name: o.name,
      priceDelta: paiseToRupees(o.priceDeltaPaise),
      isDefault: o.isDefault,
      isAvailable: o.isAvailable,
    })),
  };
}

const COMPLAINT_PHOTO = {
  PENDING: 'PROCESSING',
  UPLOADED: 'PROCESSING',
  PROCESSED: 'READY',
  FAILED: 'FAILED',
} as const;

/** A complaint for the customer who wrote it: not who handles it, nor what the store told the admin. */
export function toComplaintDto(row: ComplaintRow): ComplaintDto {
  return {
    id: row.id,
    order: row.order && {
      id: row.order.id,
      orderNumber: row.order.order_number,
      pickupToken: row.order.pickup_token,
      storeName: row.order.store_name,
    },
    // Text with a CHECK in the database, so the generated types say string.
    kind: row.kind as ComplaintDto['kind'],
    body: row.body,
    status: row.status as ComplaintDto['status'],
    resolution: row.resolution as ComplaintDto['resolution'],
    resolutionNote: row.resolution_note,
    photo: row.photo && COMPLAINT_PHOTO[row.photo.status],
    createdAt: toIso(row.created_at),
    resolvedAt: row.resolved_at && toIso(row.resolved_at),
  };
}

/** For who answers it: the store's managers and owner, or an admin. */
export function toHandledComplaintDto(row: ComplaintRow): HandledComplaintDto {
  return {
    ...toComplaintDto(row),
    customerName: row.customer.name,
    escalationReason: row.escalation_reason as HandledComplaintDto['escalationReason'],
    storeNote: row.store_note,
  };
}

const hhmm = (time: string): string => time.slice(0, 5);

/** An instant's store-local day (YYYY-MM-DD) and time (HH:MM). */
function localDayTime(iso: string, timeZone: string): { day: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

const daysBetween = (later: string, earlier: string): number =>
  Math.round((Date.parse(later) - Date.parse(earlier)) / (24 * 60 * 60 * 1000));

/** A run's times in the window's own terms, so a manager's editor starts from this run as it stands. */
function runLocal(
  run: OrderWindowRow['order_window_runs'][number],
  timeZone: string,
): OrderWindowRunLocalDto {
  const opens = localDayTime(run.opens_at, timeZone);
  const cutoff = localDayTime(run.cutoff_at, timeZone);
  return {
    opensDaysBefore: daysBetween(run.pickup_on, opens.day),
    opensAt: opens.time,
    cutoffDaysBefore: daysBetween(run.pickup_on, cutoff.day),
    cutoffAt: cutoff.time,
    pickupFrom: localDayTime(run.pickup_from, timeZone).time,
    pickupUntil: localDayTime(run.pickup_until, timeZone).time,
  };
}

export function toOrderWindowDto(row: OrderWindowRow): OrderWindowDto {
  return {
    id: row.id,
    name: row.name,
    repeatWeekdays: row.repeat_weekdays,
    onceOn: row.once_on,
    opensDaysBefore: row.opens_days_before,
    opensAt: row.opens_at === null ? null : hhmm(row.opens_at),
    cutoffDaysBefore: row.cutoff_days_before,
    cutoffAt: hhmm(row.cutoff_at),
    pickupFrom: hhmm(row.pickup_from),
    pickupUntil: hhmm(row.pickup_until),
    maxOrders: row.max_orders,
    allowModifiers: row.allow_modifiers,
    allowNotes: row.allow_notes,
    items: row.order_window_items.map((item) => ({
      menuItemId: item.menu_item_id,
      maxQty: item.max_qty,
      fixedOptionIds: item.fixed_modifier_option_ids,
    })),
    runs: row.order_window_runs.map((run) => ({
      id: run.id,
      pickupOn: run.pickup_on,
      opensAt: toIso(run.opens_at),
      cutoffAt: toIso(run.cutoff_at),
      pickupFrom: toIso(run.pickup_from),
      pickupUntil: toIso(run.pickup_until),
      skipped: run.skipped,
      changed: run.changed_at !== null,
      orderCount: run.orders[0]?.count ?? 0,
      local: runLocal(run, row.stores.timezone),
    })),
  };
}

/** The caller's own review: a thumb is stored as 5 (up) or 1 (down). */
export function toReviewDto(row: ReviewRow, editableUntil: Date): ReviewDto {
  return {
    id: row.id,
    orderId: row.order_id,
    rating: row.rating,
    comment: row.comment,
    tags: row.tags,
    items: row.items.map((i) => ({ orderItemId: i.order_item_id, liked: i.rating === 5 })),
    status: row.status as ReviewDto['status'],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    editableUntil: editableUntil.toISOString(),
  };
}

/** A store's figures (a day, a month, a range or a branch) as the analytics API sends them. */
export function toAnalyticsFiguresDto(f: Figures): AnalyticsFiguresDto {
  return {
    ordersPaid: f.orders_paid,
    ordersCollected: f.orders_collected,
    ordersExpired: f.orders_expired,
    ordersCancelled: f.orders_cancelled,
    ordersRejected: f.orders_rejected,
    grossSalesPaise: f.gross_sales_paise,
    refundsPaise: f.refunds_paise,
    netSalesPaise: f.net_sales_paise,
    commissionPaise: f.commission_paise,
    avgAcceptSeconds: f.avg_accept_seconds,
    avgPrepMinutes: f.avg_prep_minutes,
    p90PrepMinutes: f.p90_prep_minutes,
    slaBreaches: f.sla_breaches,
    uniqueCustomers: f.unique_customers,
    newCustomers: f.new_customers,
    ratingCount: f.rating_count,
    rating: ratingOf(f),
  };
}

/** The analytics export's columns (GET …/analytics/export.csv), one line per day; money in rupees. */
export const ANALYTICS_CSV_HEADER = [
  'Date',
  'Orders paid',
  'Collected',
  'Expired',
  'Cancelled',
  'Rejected',
  'Gross sales (INR)',
  'Refunds (INR)',
  'Net sales (INR)',
  'Commission (INR)',
  'Average acceptance (seconds)',
  'Average preparation (minutes)',
  '90th percentile preparation (minutes)',
  'Late orders',
  'Customers',
  'New customers',
  'Ratings',
  'Average rating',
] as const;

/** One day's cells, in ANALYTICS_CSV_HEADER's order. */
export function toAnalyticsCsvCells(day: DayFigures): (string | number | null)[] {
  const rating = ratingOf(day);
  return [
    day.business_date,
    day.orders_paid,
    day.orders_collected,
    day.orders_expired,
    day.orders_cancelled,
    day.orders_rejected,
    paiseToRupeeText(day.gross_sales_paise),
    paiseToRupeeText(day.refunds_paise),
    paiseToRupeeText(day.net_sales_paise),
    paiseToRupeeText(day.commission_paise),
    day.avg_accept_seconds,
    day.avg_prep_minutes,
    day.p90_prep_minutes,
    day.sla_breaches,
    day.unique_customers,
    day.new_customers,
    day.rating_count,
    rating === null ? null : rating.toFixed(2),
  ];
}

/**
 * The writer as a stranger may see them: the first name and the last name's initial ("Asha K."), a one-word name as it
 * is, and "A customer" for a deleted account (delete_own_account renames it "Deleted customer"). Never the surname.
 */
export function reviewAuthor(name: string | null | undefined, deleted: boolean): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (deleted || !first) return 'A customer';
  const last = words.length > 1 ? words.at(-1) : undefined;
  return last ? `${first} ${[...last][0]}.` : first;
}

/** A published review as anyone reads it: no user id, no order id, no status. */
export function toPublicReviewDto(row: ReviewListRow): PublicReviewDto {
  return {
    id: row.id,
    rating: row.rating,
    comment: row.comment,
    tags: row.tags,
    items: row.items.map((i) => ({
      menuItemId: i.menu_item_id,
      name: i.line.name,
      liked: i.rating === 5,
    })),
    createdAt: toIso(row.created_at),
    author: reviewAuthor(row.author.name, row.author.deleted_at !== null),
  };
}

/** A review as its café's managers and an admin read it: the public view, its status, the report and the decision. */
export function toManagedReviewDto(row: ReviewListRow): ManagedReviewDto {
  return {
    ...toPublicReviewDto(row),
    storeId: row.store_id,
    storeName: row.store.name,
    orderId: row.order_id,
    status: row.status as ManagedReviewDto['status'],
    reported:
      row.reported_reason && row.reported_at
        ? { reason: row.reported_reason, at: toIso(row.reported_at) }
        : null,
    moderated:
      row.moderated_reason && row.moderated_at
        ? { reason: row.moderated_reason, at: toIso(row.moderated_at) }
        : null,
  };
}

interface CostRow {
  unit_cost_paise: number;
  effective_from: string;
  from_template: boolean;
}

const toUnitCostDto = (row: CostRow | undefined): UnitCostDto | null =>
  row
    ? {
        unitCostPaise: row.unit_cost_paise,
        effectiveFrom: row.effective_from,
        source: row.from_template ? 'TEMPLATE' : 'OWN',
      }
    : null;

export function toCostsDto({
  timezone,
  items,
  groups,
  itemGroupIds,
  itemCosts,
  optionCosts,
}: Awaited<ReturnType<typeof listCosts>>): CostsDto {
  return {
    timezone,
    items: items.map((item) => ({
      menuItemId: item.id,
      name: item.name,
      category: item.category,
      modifierGroupIds: itemGroupIds[item.id] ?? [],
      cost: toUnitCostDto(itemCosts.get(item.id)),
    })),
    modifierGroups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name,
        cost: toUnitCostDto(optionCosts.get(option.id)),
      })),
    })),
  };
}

export function toExpenseDto(row: ExpenseRow): ExpenseDto {
  return {
    id: row.id,
    category: row.category,
    amountPaise: row.amount_paise,
    incurredOn: row.incurred_on,
    // The column's CHECK admits only these two.
    recurrence: row.recurrence as ExpenseDto['recurrence'],
    note: row.note,
    createdAt: row.created_at,
  };
}
