import type { SiteSettings } from '../../types/api';
import { validateEmail, validatePhone } from '../auth/validation';
import { VALIDATION } from '../config/fallbacks';

/**
/** Every setting the form edits: the keys of SiteSettings except the timestamp. */
export type SettingKey = Exclude<keyof SiteSettings, 'updatedAt'>;

interface IntegerSetting {
  kind: 'integer';
  label: string;
  hint: string;
  min: number;
  max: number;
}

interface SemverSetting {
  kind: 'semver';
  label: string;
  hint: string;
}

interface TextSetting {
  /** May be empty: the /policies page then leaves it out. */
  kind: 'text' | 'email' | 'tel';
  label: string;
  hint: string;
  max: number;
}

export type SettingField = IntegerSetting | SemverSetting | TextSetting;

/**
 * The admin form's registry, in display order. Bounds are the API's (server/src/schemas/admin.schema.ts) and the
 * site_settings check constraints; docs/CONFIGURATION.md lists who reads each one.
 */
export const SETTING_FIELDS: Record<SettingKey, SettingField> = {
  customerOrderHistoryLimit: {
    kind: 'integer',
    label: 'Customer order history',
    hint: 'How many of their newest orders a customer sees',
    min: 1,
    max: 200,
  },
  maxLinesPerOrder: {
    kind: 'integer',
    label: 'Items per order',
    hint: 'Most different items one order may have',
    min: 1,
    max: 100,
  },
  orderPollMs: {
    kind: 'integer',
    label: 'Order page refresh (ms)',
    hint: 'How often a customer’s open order checks for a new status',
    ...VALIDATION.pollMs,
  },
  ordersPollMs: {
    kind: 'integer',
    label: 'Order list refresh (ms)',
    hint: 'How often the customer’s order list refreshes',
    ...VALIDATION.pollMs,
  },
  staffBoardPollMs: {
    kind: 'integer',
    label: 'Staff board refresh (ms)',
    hint: 'How often the kitchen board checks for new orders',
    ...VALIDATION.pollMs,
  },
  clientErrorSamplePercent: {
    kind: 'integer',
    label: 'Error reporting (%)',
    hint: 'Share of page loads that send their app errors to the server (0 turns reporting off)',
    min: 0,
    max: 100,
  },
  maxCancellationFeePercent: {
    kind: 'integer',
    label: 'Maximum cancellation fee (%)',
    hint: 'Keep it at 0: every cancellation is then a full refund. A fee for customers is lawful only if the store pays the same when it cancels (E-Commerce Rules 2020, rule 4(8)), so ask a lawyer before raising it. The Policies page promises customers no fee',
    min: 0,
    max: 100,
  },
  standardCancelMinutes: {
    kind: 'integer',
    label: 'Free cancellation (minutes)',
    hint: 'How long after ordering a customer may still cancel for a full refund, at every store on the Standard policy, unless the kitchen has started the order',
    min: 1,
    max: 60,
  },
  holdTtlSeconds: {
    kind: 'integer',
    label: 'Checkout hold (s)',
    hint: 'How long a checkout keeps its stock while the customer pays (120 to 1800 seconds)',
    min: 120,
    max: 1800,
  },
  defaultCommissionBps: {
    kind: 'integer',
    label: 'Default commission (bps)',
    hint: "The platform's share of each order in basis points, 100 = 1% (0 to 5000); a paid order keeps the rate it was paid at",
    min: 0,
    max: 5000,
  },
  complaintWindowHours: {
    kind: 'integer',
    label: 'Complaint window (hours)',
    hint: 'How long after collection a customer may report an order to the café. Later complaints go to the grievance officer',
    min: 1,
    max: 168,
  },
  complaintReviewLimit: {
    kind: 'integer',
    label: 'Complaints before review',
    hint: 'A customer with more than this many upheld complaints in 30 days has the next ones decided by an admin, not the café',
    min: 0,
    max: 20,
  },
  whatsappMonthlyTemplateCap: {
    kind: 'integer',
    label: 'WhatsApp messages a month',
    hint: 'Order updates sent on WhatsApp each month, across every café; each one costs money. 0 sends none',
    min: 0,
    max: 1000000,
  },
  orderWindowHorizonWeeks: {
    kind: 'integer',
    label: 'Pre-order weeks ahead',
    hint: 'How many weeks of a repeating pre-order customers can see and order ahead (1 to 12)',
    min: 1,
    max: 12,
  },
  pickupReminderMinutes: {
    kind: 'integer',
    label: 'Pre-order pickup reminder',
    hint: "Minutes before a pre-order's pickup its customers are reminded (5 to 240)",
    min: 5,
    max: 240,
  },
  maxActiveAnnouncements: {
    kind: 'integer',
    label: 'Banner: posted slides per store',
    hint: 'How many slides a café may have up or scheduled at once (1 to 10)',
    min: 1,
    max: 10,
  },
  maxBannerSlides: {
    kind: 'integer',
    label: 'Banner: slides shown',
    hint: 'The most slides one banner shows, automatic ones included (1 to 8)',
    min: 1,
    max: 8,
  },
  newItemDays: {
    kind: 'integer',
    label: 'Banner: days an item is new',
    hint: 'How long a new menu item appears on the "New on the menu" slide (1 to 30)',
    min: 1,
    max: 30,
  },
  trendingWindowMinutes: {
    kind: 'integer',
    label: 'Banner: trending window (minutes)',
    hint: 'Trending counts the orders of this many past minutes (30 to 720)',
    min: 30,
    max: 720,
  },
  trendingMinOrders: {
    kind: 'integer',
    label: 'Banner: orders to trend',
    hint: 'An item trends once it is in at least this many orders in the window (2 to 100)',
    min: 2,
    max: 100,
  },
  grievanceOfficerName: {
    kind: 'text',
    label: 'Grievance officer: name',
    hint: 'Shown to everyone on the Policies page, as the E-Commerce Rules 2020 ask. Anything left empty is not shown',
    max: VALIDATION.legal.nameMax,
  },
  grievanceOfficerDesignation: {
    kind: 'text',
    label: 'Grievance officer: designation',
    hint: 'Their role, on the Policies page',
    max: VALIDATION.legal.nameMax,
  },
  grievanceOfficerEmail: {
    kind: 'email',
    label: 'Grievance officer: email',
    hint: 'Where complaints go. The page promises an answer within 48 hours, so use an address someone reads every day',
    max: VALIDATION.legal.emailMax,
  },
  grievanceOfficerPhone: {
    kind: 'tel',
    label: 'Grievance officer: phone',
    hint: 'On the Policies page',
    max: VALIDATION.legal.phoneMax,
  },
  sellerLegalName: {
    kind: 'text',
    label: 'Legal name of the business',
    hint: 'The registered name, on the Policies page',
    max: VALIDATION.legal.sellerNameMax,
  },
  sellerAddress: {
    kind: 'text',
    label: 'Business address',
    hint: 'The registered address, on the Policies page',
    max: VALIDATION.legal.addressMax,
  },
  supportEmail: {
    kind: 'email',
    label: 'Support email',
    hint: 'For questions that are not complaints, on the Policies page',
    max: VALIDATION.legal.emailMax,
  },
  minClientVersion: {
    kind: 'semver',
    label: 'Minimum app version',
    hint: 'Older app versions are asked to refresh (0.0.0 asks nobody)',
  },
};

export const SETTING_KEYS = Object.keys(SETTING_FIELDS) as SettingKey[];

export type SettingsDraft = Record<SettingKey, string>;

/** Blank for a field an older API does not send, so it cannot block saving the others. */
export function toDraft(settings: SiteSettings): SettingsDraft {
  return Object.fromEntries(
    SETTING_KEYS.map((key) => [key, String(settings[key] ?? '')]),
  ) as SettingsDraft;
}

/** The field's hint with its accepted range, for the input's helper text. */
export function settingHint(key: SettingKey): string {
  const field = SETTING_FIELDS[key];
  // Word joiners keep the range in one piece: a 360px line must not break it at the dash.
  return field.kind === 'integer'
    ? `${field.hint} (${field.min}\u2060–\u2060${field.max})`
    : field.hint;
}

/** An error message for a typed value, or null when it is valid. */
export function validateSetting(key: SettingKey, raw: string): string | null {
  const field = SETTING_FIELDS[key];
  const value = raw.trim();
  if (field.kind === 'semver') {
    return /^\d+\.\d+\.\d+$/.test(value) ? null : 'Enter a version like 1.2.3.';
  }
  if (field.kind !== 'integer') {
    if (value.length > field.max) return `Use at most ${field.max} characters.`;
    if (value === '' || field.kind === 'text') return null;
    return (field.kind === 'email' ? validateEmail(value) : validatePhone(value)) ?? null;
  }
  // A sign is a whole number too: -5 is out of range, and the message should say so.
  if (!/^-?\d+$/.test(value)) return 'Enter a whole number.';
  const n = Number(value);
  if (n < field.min || n > field.max) return `Must be between ${field.min} and ${field.max}.`;
  return null;
}

/** Only the fields whose typed value differs from what is saved, typed for the API. */
export function changedSettings(
  saved: SiteSettings,
  draft: SettingsDraft,
): Partial<Pick<SiteSettings, SettingKey>> {
  const changes: Partial<Record<SettingKey, number | string>> = {};
  for (const key of SETTING_KEYS) {
    const value = SETTING_FIELDS[key].kind === 'integer' ? Number(draft[key]) : draft[key].trim();
    if (value !== (saved[key] ?? '')) changes[key] = value;
  }
  return changes as Partial<Pick<SiteSettings, SettingKey>>;
}
