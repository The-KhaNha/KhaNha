import type { SiteSettings } from '../../types/api';
import { validateEmail, validatePhone } from '../auth/validation';
import { VALIDATION } from '../config/fallbacks';

/** Every setting the form edits: the keys of SiteSettings except the timestamp. */
export type SettingKey = Exclude<keyof SiteSettings, 'updatedAt'>;

export type SettingGroup =
  | 'ordering'
  | 'cancellation'
  | 'complaints'
  | 'banner'
  | 'discovery'
  | 'whatsapp'
  | 'legal'
  | 'app-health';

/** The group list of `/admin/settings`, in the order shown; each is a form of its own. */
export const SETTING_GROUPS: readonly { id: SettingGroup; label: string }[] = [
  { id: 'ordering', label: 'Ordering' },
  { id: 'cancellation', label: 'Cancellation and commission' },
  { id: 'complaints', label: 'Complaints' },
  { id: 'banner', label: 'Banner' },
  { id: 'discovery', label: 'Discovery' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'legal', label: 'Legal and contact' },
  { id: 'app-health', label: 'App health' },
];

interface Setting {
  group: SettingGroup;
  label: string;
  hint: string;
}

interface IntegerSetting extends Setting {
  /** decimal: up to two places (a numeric(3,2) column). */
  kind: 'integer' | 'decimal';
  min: number;
  max: number;
}

interface SemverSetting extends Setting {
  kind: 'semver';
}

interface TextSetting extends Setting {
  /** May be empty: the /policies page then leaves it out. */
  kind: 'text' | 'email' | 'tel';
  max: number;
}

type SettingField = IntegerSetting | SemverSetting | TextSetting;

/**
 * The admin form's registry, in display order within each group. Bounds are the API's (server/src/schemas/admin.schema.ts) and the
 * site_settings check constraints; docs/CONFIGURATION.md lists who reads each one.
 */
export const SETTING_FIELDS: Record<SettingKey, SettingField> = {
  maxLinesPerOrder: {
    group: 'ordering',
    kind: 'integer',
    label: 'Items per order',
    hint: 'The most different dishes one order can hold. Stops mistaken or prank orders with dozens of lines',
    min: 1,
    max: 100,
  },
  holdTtlSeconds: {
    group: 'ordering',
    kind: 'integer',
    label: 'Checkout hold (seconds)',
    hint: 'While a customer pays, the dishes in their cart are set aside so nobody else can take them. This is how long they stay set aside: 600 is 10 minutes',
    min: 120,
    max: 1800,
  },
  maxPendingCheckouts: {
    group: 'ordering',
    kind: 'integer',
    label: 'Unpaid checkouts per customer',
    hint: 'How many checkouts one customer can leave unpaid at once. Each one sets dishes aside, so a low number stops one person from holding a café’s stock',
    min: 1,
    max: 50,
  },
  orderWindowHorizonWeeks: {
    group: 'ordering',
    kind: 'integer',
    label: 'Pre-order weeks ahead',
    hint: 'For pre-orders that repeat every week: how many weeks ahead customers can see and order',
    min: 1,
    max: 12,
  },
  pickupReminderMinutes: {
    group: 'ordering',
    kind: 'integer',
    label: 'Pre-order pickup reminder',
    hint: "How many minutes before a pre-order's pickup its customers get a reminder: 5 to 240",
    min: 5,
    max: 240,
  },
  customerOrderHistoryLimit: {
    group: 'ordering',
    kind: 'integer',
    label: 'Customer order history',
    hint: 'How many of their most recent orders a customer can see in their order list',
    min: 1,
    max: 200,
  },
  usualsMinOrders: {
    group: 'ordering',
    kind: 'integer',
    label: 'Usuals: orders needed',
    hint: 'How many separate orders a dish must be in before it shows under \u201cYour usuals\u201d for that customer',
    min: 1,
    max: 10,
  },
  usualsHalfLifeDays: {
    group: 'ordering',
    kind: 'integer',
    label: 'Usuals: days an order fades over',
    hint: 'For the order of \u201cYour usuals\u201d: an order this many days old counts about a third as much as one from today',
    min: 7,
    max: 180,
  },
  standardCancelMinutes: {
    group: 'cancellation',
    kind: 'integer',
    label: 'Free cancellation (minutes)',
    hint: 'For cafés on the Standard cancellation policy: how many minutes after ordering a customer can still cancel and get all their money back, as long as the kitchen has not started',
    min: 1,
    max: 60,
  },
  maxCancellationFeePercent: {
    group: 'cancellation',
    kind: 'integer',
    label: 'Maximum cancellation fee (%)',
    hint: 'The most a café may keep when a customer cancels. Keep it at 0, so every cancellation is a full refund: the law (E-Commerce Rules 2020) allows a fee only if the café pays the same when it cancels, and above 0 the Policies page tells customers a café may keep up to this share. Ask a lawyer before raising it',
    min: 0,
    max: 100,
  },
  defaultCommissionBps: {
    group: 'cancellation',
    kind: 'integer',
    label: 'Default platform commission (basis points)',
    hint: "The platform's share of each order. A café that has its own rate keeps that rate instead. 100 is 1%, so 250 means 2.5%. An order already paid keeps the share it was paid at",
    min: 0,
    max: 5000,
  },
  reviewWindowDays: {
    group: 'ordering',
    kind: 'integer',
    label: 'Ratings: days to rate an order',
    hint: 'How many days after picking up an order a customer can still rate it',
    min: 1,
    max: 30,
  },
  ratingMinCount: {
    group: 'ordering',
    kind: 'integer',
    label: 'Ratings: how many before a score shows',
    hint: 'A café’s stars, and a dish’s share of thumbs up, stay hidden until this many customers have rated it, so one early review does not decide them',
    min: 1,
    max: 100,
  },
  ratingPriorMean: {
    group: 'ordering',
    kind: 'decimal',
    label: 'Ratings: starting score',
    hint: 'A new café’s stars start near this score and move towards its real ratings as more come in. Up to two decimals, such as 4.25',
    min: 1,
    max: 5,
  },
  ratingPriorWeight: {
    group: 'ordering',
    kind: 'integer',
    label: 'Ratings: weight of the starting score',
    hint: 'How many ratings the starting score counts as. Higher keeps a café’s stars steady for longer; 0 shows its own average straight away',
    min: 0,
    max: 1000,
  },
  complaintWindowHours: {
    group: 'complaints',
    kind: 'integer',
    label: 'Complaint window (hours)',
    hint: 'How many hours after picking up an order a customer can report a problem to the café. After that, complaints go to the grievance officer',
    min: 1,
    max: 168,
  },
  complaintReviewLimit: {
    group: 'complaints',
    kind: 'integer',
    label: 'Complaints before review',
    hint: 'If a customer has more than this many complaints accepted in 30 days, an admin decides their next ones instead of the café. This helps catch people abusing refunds',
    min: 0,
    max: 20,
  },
  maxActiveAnnouncements: {
    group: 'banner',
    kind: 'integer',
    label: 'Banner: posted slides per store',
    hint: 'How many of its own banner messages a café can have showing or scheduled at the same time',
    min: 1,
    max: 10,
  },
  maxBannerSlides: {
    group: 'banner',
    kind: 'integer',
    label: 'Banner: slides shown',
    hint: 'The most slides one banner shows, counting automatic ones such as "New on the menu"',
    min: 1,
    max: 8,
  },
  newItemDays: {
    group: 'banner',
    kind: 'integer',
    label: 'Banner: days an item is new',
    hint: 'How many days a newly added dish shows on the "New on the menu" slide',
    min: 1,
    max: 30,
  },
  trendingWindowMinutes: {
    group: 'banner',
    kind: 'integer',
    label: 'Banner: trending window (minutes)',
    hint: 'A dish counts as trending from the orders of this many recent minutes: 120 is the last 2 hours',
    min: 30,
    max: 720,
  },
  trendingMinOrders: {
    group: 'banner',
    kind: 'integer',
    label: 'Banner: orders to trend',
    hint: 'How many orders in that time a dish needs before it shows as trending',
    min: 2,
    max: 100,
  },
  whatsappMonthlyTemplateCap: {
    group: 'whatsapp',
    kind: 'integer',
    label: 'WhatsApp messages a month',
    hint: 'The most order updates sent on WhatsApp in a month, for all cafés together. Each message costs money; 0 sends none',
    min: 0,
    max: 1000000,
  },
  grievanceOfficerName: {
    group: 'legal',
    kind: 'text',
    label: 'Grievance officer: name',
    hint: 'The person customers can take a complaint to when the café does not solve it, shown on the Policies page as the E-Commerce Rules 2020 require. Anything left empty is not shown',
    max: VALIDATION.legal.nameMax,
  },
  grievanceOfficerDesignation: {
    group: 'legal',
    kind: 'text',
    label: 'Grievance officer: designation',
    hint: 'Their job title, shown on the Policies page',
    max: VALIDATION.legal.nameMax,
  },
  grievanceOfficerEmail: {
    group: 'legal',
    kind: 'email',
    label: 'Grievance officer: email',
    hint: 'Where those complaints go. The Policies page promises a reply within 48 hours, so use an inbox someone checks every day',
    max: VALIDATION.legal.emailMax,
  },
  grievanceOfficerPhone: {
    group: 'legal',
    kind: 'tel',
    label: 'Grievance officer: phone',
    hint: 'Shown on the Policies page',
    max: VALIDATION.legal.phoneMax,
  },
  sellerLegalName: {
    group: 'legal',
    kind: 'text',
    label: 'Legal name of the business',
    hint: 'The business name as registered, shown on the Policies page',
    max: VALIDATION.legal.sellerNameMax,
  },
  sellerAddress: {
    group: 'legal',
    kind: 'text',
    label: 'Business address',
    hint: 'The registered business address, shown on the Policies page',
    max: VALIDATION.legal.addressMax,
  },
  supportEmail: {
    group: 'legal',
    kind: 'email',
    label: 'Support email',
    hint: 'Where customers write with questions that are not complaints, shown on the Policies page',
    max: VALIDATION.legal.emailMax,
  },
  orderPollMs: {
    group: 'app-health',
    kind: 'integer',
    label: 'Order page refresh (milliseconds)',
    hint: 'How often a customer’s open order checks for news, such as “ready for pickup”. 1000 is 1 second; lower is quicker but uses more data and server work',
    ...VALIDATION.pollMs,
  },
  ordersPollMs: {
    group: 'app-health',
    kind: 'integer',
    label: 'Order list refresh (milliseconds)',
    hint: 'How often a customer’s list of orders updates itself. 1000 is 1 second',
    ...VALIDATION.pollMs,
  },
  staffBoardPollMs: {
    group: 'app-health',
    kind: 'integer',
    label: 'Staff board refresh (milliseconds)',
    hint: 'How often the kitchen screen checks for new orders. 1000 is 1 second; lower shows orders sooner but uses more data and server work',
    ...VALIDATION.pollMs,
  },
  clientErrorSamplePercent: {
    group: 'app-health',
    kind: 'integer',
    label: 'Error reports (% of visits)',
    hint: 'Out of every 100 visits to the app, how many send their errors to the developers so they can fix them. 0 turns this off',
    min: 0,
    max: 100,
  },
  discoveryRadiusKm: {
    group: 'discovery',
    kind: 'integer',
    label: 'Near you: distance (km)',
    hint: 'How far from a customer a café can be and still show under "Near you"',
    min: 1,
    max: 50,
  },
  storeRankWeightDistance: {
    group: 'discovery',
    kind: 'integer',
    label: 'Near you: weight of distance (%)',
    hint: 'How much being close counts when ordering "Near you". The three weights must add up to 100',
    min: 0,
    max: 100,
  },
  storeRankWeightRating: {
    group: 'discovery',
    kind: 'integer',
    label: 'Near you: weight of rating (%)',
    hint: "How much a café's stars count. The three weights must add up to 100",
    min: 0,
    max: 100,
  },
  storeRankWeightPopularity: {
    group: 'discovery',
    kind: 'integer',
    label: 'Near you: weight of popularity (%)',
    hint: "How much last week's collected orders count. The three weights must add up to 100",
    min: 0,
    max: 100,
  },
  maxFavouriteStores: {
    group: 'discovery',
    kind: 'integer',
    label: 'My restaurants: places per customer',
    hint: 'The most cafés one customer can keep in My restaurants',
    min: 1,
    max: 200,
  },
  minClientVersion: {
    group: 'app-health',
    kind: 'semver',
    label: 'Minimum app version',
    hint: 'Anyone on an older version of the app is asked to refresh the page. 0.0.0 asks nobody. Change it only when a developer asks you to',
  },
};

export const RANK_WEIGHTS = [
  'storeRankWeightDistance',
  'storeRankWeightRating',
  'storeRankWeightPopularity',
] as const satisfies readonly SettingKey[];

/** The weights' own rule (site_settings_store_rank_weights_sum), shown on the last of them; null when they add up. */
export function rankWeightsError(draft: SettingsDraft): string | null {
  const sum = RANK_WEIGHTS.reduce((total, key) => total + Number(draft[key]), 0);
  return sum === 100 ? null : `The three weights add up to ${sum}; make them 100.`;
}

export const SETTING_KEYS = Object.keys(SETTING_FIELDS) as SettingKey[];

/** Money, or who may use the app at all: a save that changes one asks first. */
export const RISKY_SETTINGS: SettingKey[] = [
  'maxCancellationFeePercent',
  'defaultCommissionBps',
  'minClientVersion',
];

export const groupKeys = (group: SettingGroup): SettingKey[] =>
  SETTING_KEYS.filter((key) => SETTING_FIELDS[key].group === group);

const GROUP_SUMMARIES: Record<SettingGroup, (s: SiteSettings) => string[]> = {
  ordering: (s) => [`${s.maxLinesPerOrder} items per order`, `hold ${s.holdTtlSeconds} s`],
  cancellation: (s) => [
    `Free cancel ${s.standardCancelMinutes} min`,
    `fee ${s.maxCancellationFeePercent}%`,
  ],
  complaints: (s) => [
    `Window ${s.complaintWindowHours} h`,
    `review after ${s.complaintReviewLimit}`,
  ],
  banner: (s) => [`${s.maxBannerSlides} slides`, `new for ${s.newItemDays} days`],
  discovery: (s) => [`Near you ${s.discoveryRadiusKm} km`, `${s.maxFavouriteStores} places kept`],
  whatsapp: (s) => [`${s.whatsappMonthlyTemplateCap} messages a month`],
  legal: (s) => [
    s.grievanceOfficerName || 'No grievance officer',
    s.supportEmail || 'no support email',
  ],
  'app-health': (s) => [`Order refresh ${s.orderPollMs} ms`, `min version ${s.minClientVersion}`],
};

/** A group's row in the list: its current values in a line. */
export const groupSummary = (group: SettingGroup, settings: SiteSettings): string =>
  GROUP_SUMMARIES[group](settings).join(' · ');

export type SettingsDraft = Record<SettingKey, string>;

/**
 * The fields of `keys` the API sent. An older API (a tab left open across a rollback) leaves out the newest settings:
 * shown, they would be blank and required, and would block saving the others; sent, it would drop them and the save
 * would look as if it had kept them.
 */
export const sentKeys = (settings: SiteSettings, keys: SettingKey[]): SettingKey[] =>
  keys.filter((key) => settings[key] !== undefined);

/** Blank for a field an older API does not send; `sentKeys` keeps such a field out of the form. */
export function toDraft(settings: SiteSettings): SettingsDraft {
  return Object.fromEntries(
    SETTING_KEYS.map((key) => [key, String(settings[key] ?? '')]),
  ) as SettingsDraft;
}

/** The field's hint with its accepted range, for the input's helper text. */
export function settingHint(key: SettingKey): string {
  const field = SETTING_FIELDS[key];
  // Word joiners keep the range in one piece: a 360px line must not break it at the dash.
  return field.kind === 'integer' || field.kind === 'decimal'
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
  if (field.kind !== 'integer' && field.kind !== 'decimal') {
    if (value.length > field.max) return `Use at most ${field.max} characters.`;
    if (value === '' || field.kind === 'text') return null;
    return (field.kind === 'email' ? validateEmail(value) : validatePhone(value)) ?? null;
  }
  // A sign is a whole number too: -5 is out of range, and the message should say so.
  if (field.kind === 'decimal') {
    if (!/^-?\d+(\.\d{1,2})?$/.test(value)) return 'Enter a number with at most two decimals.';
  } else if (!/^-?\d+$/.test(value)) return 'Enter a whole number.';
  const n = Number(value);
  if (n < field.min || n > field.max) return `Must be between ${field.min} and ${field.max}.`;
  return null;
}

/** Only the fields of `keys` whose typed value differs from what is saved, typed for the API. */
export function changedSettings(
  saved: SiteSettings,
  draft: SettingsDraft,
  keys: SettingKey[] = SETTING_KEYS,
): Partial<Pick<SiteSettings, SettingKey>> {
  const changes: Partial<Record<SettingKey, number | string>> = {};
  for (const key of keys) {
    const { kind } = SETTING_FIELDS[key];
    const value = kind === 'integer' || kind === 'decimal' ? Number(draft[key]) : draft[key].trim();
    if (value !== (saved[key] ?? '')) changes[key] = value;
  }
  // The server takes the three ranking weights together only (their sum is checked), so one changed sends all three.
  if (RANK_WEIGHTS.some((key) => key in changes))
    for (const key of RANK_WEIGHTS) changes[key] = Number(draft[key]);
  return changes as Partial<Pick<SiteSettings, SettingKey>>;
}
