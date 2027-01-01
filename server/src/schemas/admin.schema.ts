import { z } from 'zod';
import { ROLES, STORE_STATUSES } from '../types/enums';
import { requiredPhoneField, typedText, visibleLength } from './common';
import { LIMITS } from './limits';
import { confirmNameField, createStoreSchema } from './store.schema';
import { createInviteSchema } from './team.schema';

// Same bounds as the check constraints on public.site_settings, so a bad value is a 400, never a database error.
const integer = (name: string, min: number, max: number) =>
  z
    .number(`${name} must be a number.`)
    .int(`${name} must be a whole number.`)
    .min(min, `${name} must be at least ${min}.`)
    .max(max, `${name} must be at most ${max}.`);
const limit = (name: string, max: number) => integer(name, 1, max);
const pollMs = (name: string) => integer(name, LIMITS.pollMs.min, LIMITS.pollMs.max);

// The /policies page's details: "" clears one, and the page then leaves it out.
const details = (name: string, max: number) =>
  typedText(max, `${name} must be at most ${max} characters.`);
const emailOrEmpty = (name: string) =>
  details(name, LIMITS.legal.emailMax).refine(
    (value) => value === '' || z.email().safeParse(value).success,
    `${name} must be a valid email address.`,
  );

export const updateSettingsSchema = z
  .object({
    customerOrderHistoryLimit: limit('Customer order history limit', 200).optional(),
    maxLinesPerOrder: limit('Items per order', 100).optional(),
    orderPollMs: pollMs('Order page refresh').optional(),
    ordersPollMs: pollMs('Order list refresh').optional(),
    staffBoardPollMs: pollMs('Staff board refresh').optional(),
    clientErrorSamplePercent: integer('Error reporting sample', 0, 100).optional(),
    maxCancellationFeePercent: integer('Maximum cancellation fee', 0, 100).optional(),
    standardCancelMinutes: integer('Free cancellation', 1, 60).optional(),
    holdTtlSeconds: integer('Checkout hold', 120, 1800).optional(),
    defaultCommissionBps: integer('Default commission', 0, 5000).optional(),
    complaintWindowHours: integer('Complaint window', 1, 168).optional(),
    reviewWindowDays: integer('Rating window', 1, 30).optional(),
    ratingMinCount: integer('Ratings before a score shows', 1, 100).optional(),
    // numeric(3,2): the database keeps two decimals.
    ratingPriorMean: z
      .number('Starting score must be a number.')
      .min(1, 'Starting score must be at least 1.')
      .max(5, 'Starting score must be at most 5.')
      .optional(),
    ratingPriorWeight: integer('Starting score weight', 0, 1000).optional(),
    complaintReviewLimit: integer('Complaint review limit', 0, 20).optional(),
    orderWindowHorizonWeeks: integer('Pre-order weeks ahead', 1, 12).optional(),
    pickupReminderMinutes: integer('Pre-order pickup reminder', 5, 240).optional(),
    whatsappMonthlyTemplateCap: integer('WhatsApp messages a month', 0, 1_000_000).optional(),
    maxPendingCheckouts: integer('Unpaid checkouts per customer', 1, 50).optional(),
    discoveryRadiusKm: integer('Near you radius', 1, 50).optional(),
    storeRankWeightDistance: integer('Distance weight', 0, 100).optional(),
    storeRankWeightRating: integer('Rating weight', 0, 100).optional(),
    storeRankWeightPopularity: integer('Popularity weight', 0, 100).optional(),
    maxFavouriteStores: integer('Stores in My restaurants', 1, 200).optional(),
    maxActiveAnnouncements: integer('Posted slides per store', 1, 10).optional(),
    maxBannerSlides: integer('Slides on a banner', 1, 8).optional(),
    newItemDays: integer('New item days', 1, 30).optional(),
    trendingWindowMinutes: integer('Trending window', 30, 720).optional(),
    trendingMinOrders: integer('Trending orders', 2, 100).optional(),
    usualsMinOrders: integer('Usuals orders', 1, 10).optional(),
    usualsHalfLifeDays: integer('Usuals half-life', 7, 180).optional(),
    grievanceOfficerName: details('Grievance officer name', LIMITS.legal.nameMax).optional(),
    grievanceOfficerDesignation: details(
      'Grievance officer designation',
      LIMITS.legal.nameMax,
    ).optional(),
    grievanceOfficerEmail: emailOrEmpty('Grievance officer email').optional(),
    grievanceOfficerPhone: details('Grievance officer phone', LIMITS.legal.phoneMax)
      .refine(
        (value) => value === '' || requiredPhoneField.safeParse(value).success,
        'Grievance officer phone must be a valid phone number.',
      )
      .optional(),
    sellerLegalName: details('Seller legal name', LIMITS.legal.sellerNameMax).optional(),
    sellerAddress: details('Seller address', LIMITS.legal.addressMax).optional(),
    supportEmail: emailOrEmpty('Support email').optional(),
    minClientVersion: z
      .string('Minimum client version must be text.')
      .regex(/^\d+\.\d+\.\d+$/, 'Minimum client version must look like 1.2.3.')
      .optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'Send at least one setting to change.',
  })
  // site_settings_store_rank_weights_sum: the three change together, or the check would refuse a lone one.
  .refine(
    ({ storeRankWeightDistance: d, storeRankWeightRating: r, storeRankWeightPopularity: p }) =>
      [d, r, p].every((w) => w === undefined) ||
      (d !== undefined && r !== undefined && p !== undefined && d + r + p === 100),
    { message: 'Send the three ranking weights together, adding up to 100.' },
  );

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

/** One page of GET /api/admin/audit: newest first, `limit` rows. */
export const AUDIT_PAGE = { default: 50, max: 100 } as const;

// The entity types the audit_row_change triggers write: the first part of each trigger's action. A new audited table
// adds its type here; audit-read.test.ts compares this list with the triggers.
export const AUDIT_ENTITY_TYPES = [
  'site_settings',
  'order',
  'profile',
  'menu_item',
  'feature_flag',
  'brand',
  'store',
  'membership',
  'store_settings',
  'store_hours',
  'schedule_exception',
  'invite',
  'brand_invite',
  'modifier_group',
  'modifier_option',
  'cancellation_policy',
  'complaint',
  'review',
  'item_cost',
  'option_cost',
  'expense',
  'order_window',
  'order_window_run',
  'announcement',
  'store_whatsapp',
  'store_chat',
  'recon_exception',
  'refund',
] as const;

const timestamp = (name: string) =>
  z.iso
    .datetime({ offset: true, message: `${name} must be an ISO 8601 date and time.` })
    .optional();

export const auditQuerySchema = z
  .object({
    entityType: z
      .enum(AUDIT_ENTITY_TYPES, `entityType must be one of: ${AUDIT_ENTITY_TYPES.join(', ')}.`)
      .optional(),
    entityId: z
      .string()
      .trim()
      .min(1)
      .max(64, 'entityId must be at most 64 characters.')
      .optional(),
    actorId: z.uuid('actorId must be a UUID.').optional(),
    from: timestamp('from'),
    to: timestamp('to'),
    // The keyset cursor: the nextCursor of the previous page.
    before: z.coerce
      .number('before must be a number.')
      .int('before must be a whole number.')
      .positive('before must be at least 1.')
      .optional(),
    limit: z.coerce
      .number('limit must be a number.')
      .int('limit must be a whole number.')
      .min(1, 'limit must be at least 1.')
      .max(AUDIT_PAGE.max, `limit must be at most ${AUDIT_PAGE.max}.`)
      // Defaulted in listAudit: a required key here would not fit Express's ParsedQs-typed route handlers.
      .optional(),
  })
  // An entity id alone could match rows of several types, and the entity index starts with the type.
  .refine((query) => query.entityId === undefined || query.entityType !== undefined, {
    message: 'Send entityType with entityId.',
    path: ['entityType'],
  })
  // An inverted range would read as "nothing changed" instead of a mistake.
  .refine((query) => !query.from || !query.to || Date.parse(query.from) < Date.parse(query.to), {
    message: 'from must be before to.',
    path: ['from'],
  });

export type AuditQuery = z.infer<typeof auditQuerySchema>;

// A flag's targeting (feature_flags.rules). Each list narrows who gets the flag; a missing one narrows nothing. Strict:
// a misspelt key ("storeId") stripped silently would turn a targeted flag on for everyone.
const noDuplicates = (list: readonly string[]) => new Set(list).size === list.length;

export const flagRulesSchema = z.strictObject(
  {
    storeIds: z
      .array(z.uuid('storeIds must hold store ids.'))
      .min(1)
      .max(100)
      .refine(noDuplicates, 'storeIds must not repeat a store.')
      .optional(),
    roles: z
      .array(z.enum(ROLES, `roles must be some of: ${ROLES.join(', ')}.`))
      .min(1)
      .max(ROLES.length)
      .refine(noDuplicates, 'roles must not repeat a role.')
      .optional(),
    percent: integer('percent', 0, 100).optional(),
  },
  'rules may hold only storeIds, roles and percent.',
);

export type FlagRules = z.infer<typeof flagRulesSchema>;

export const updateFlagSchema = z
  .object({
    enabled: z.boolean('enabled must be true or false.').optional(),
    clientVisible: z.boolean('clientVisible must be true or false.').optional(),
    rules: flagRulesSchema.optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'Send enabled, clientVisible or rules.',
  });

export type UpdateFlagInput = z.infer<typeof updateFlagSchema>;

// Restaurant onboarding (P7.4a): the store's name and slug rules, because create_brand names the brand's template
// store after the brand; the store invite's email rule.
export const createBrandSchema = createStoreSchema.pick({ name: true, slug: true });
export type CreateBrandInput = z.infer<typeof createBrandSchema>;

export const createBrandInviteSchema = createInviteSchema.pick({ email: true });
export type CreateBrandInviteInput = z.infer<typeof createBrandInviteSchema>;

/** PUT /api/admin/staging/team (staging only): make an account the store's brand owner, or a member of the store. */
export const stagingTeamAssignSchema = z.object({
  userId: z.uuid('userId must be an account id.'),
  storeId: z.uuid('storeId must be a store id.'),
  role: z.enum(['OWNER', 'MANAGER', 'STAFF'], 'role must be OWNER, MANAGER or STAFF.'),
});
export type StagingTeamAssignInput = z.infer<typeof stagingTeamAssignSchema>;

/** One page of GET /api/admin/stores (P7.4). */
export const ADMIN_STORE_PAGE = 50;

export const adminStoreListQuerySchema = z.object({
  status: z.enum(STORE_STATUSES, `status must be one of: ${STORE_STATUSES.join(', ')}.`).optional(),
  // The nextCursor of the previous page.
  cursor: z.coerce
    .number('cursor must be a number.')
    .int('cursor must be a whole number.')
    .min(0, 'cursor must be at least 0.')
    .optional(),
});
export type AdminStoreListQuery = z.infer<typeof adminStoreListQuerySchema>;

export const STATUS_REASON_MAX = LIMITS.store.statusReasonMax;

/** POST /api/admin/stores/:storeId/suspend, /restore, /archive: why, kept on the store and in its audit row. */
export const storeStatusReasonSchema = z.strictObject({
  reason: typedText(
    STATUS_REASON_MAX,
    `Reason must be at most ${STATUS_REASON_MAX} characters.`,
  ).refine((value) => visibleLength(value) > 0, 'Give a reason.'),
});
export type StoreStatusReasonInput = z.infer<typeof storeStatusReasonSchema>;

/** POST /api/admin/brands/:brandId/archive: the chain's name typed to confirm, and why (kept on the brand). */
export const archiveBrandSchema = storeStatusReasonSchema.extend({ confirmName: confirmNameField });
export type ArchiveBrandInput = z.infer<typeof archiveBrandSchema>;
