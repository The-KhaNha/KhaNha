/**
 * Field bounds the API enforces and the client's forms mirror. The client's one copy is
 * client/src/config/fallbacks.json (`validation`), kept equal by test/unit/limits-parity.safe.test.ts.
 */
export const LIMITS = {
  nameMin: 2,
  nameMax: 60,
  noteMax: 200,
  // bcrypt only reads the first 72 bytes, so a longer password would silently be truncated.
  password: { min: 6, max: 72 },
  phoneDigits: { min: 10, max: 15 },
  // The poll-interval site settings, in ms: faster than 2 s costs customers data, slower than a minute makes a status
  // change feel lost.
  pollMs: { min: 2000, max: 60000 },
  // POST /api/client-errors: sized so five reports stay well under the 64 KB a `keepalive` request may carry in
  // flight. The browser reporter cuts to the same bounds, so a tightened bound here must reach it too.
  clientErrors: { reportsMax: 5, messageMax: 500, stackMax: 3500, routeMax: 200 },
  // A menu item (P3.4), with the matching CHECK constraints on public.menu_items. Price in whole rupees.
  menuItem: {
    nameMin: 2,
    nameMax: 80,
    descriptionMax: 300,
    categoryMax: 40,
    priceMin: 1,
    priceMax: 100000,
    stockMax: 100000,
    // Minutes an item adds to the store's base wait (P6.1), as menu_items.prep_offset_minutes' CHECK.
    prepOffsetMax: 60,
    // Most items one import request creates (POST …/menu-items/import).
    importMax: 100,
  },
  // A store's profile (P3.1), with the matching CHECK constraints on public.stores (name, address). The slug bounds
  // are for a new branch only; existing slugs keep the wider stores.slug check.
  store: {
    nameMin: 2,
    nameMax: 80,
    slugMin: 3,
    slugMax: 48,
    taglineMax: 120,
    descriptionMax: 300,
    areaMax: 60,
    addressMax: 200,
    // What staff tell customers when they pause (P6 follow-up), as stores.pause_reason's CHECK.
    pauseReasonMax: 120,
    // Why an admin suspended, restored or archived it (P7.4), as stores.status_reason's CHECK.
    statusReasonMax: 200,
  },
  // Who answers for the platform on /policies (P7-B.7), as the CHECK constraints on public.site_settings. A phone is
  // kept as typed, so its bound leaves room for spaces and brackets around phoneDigits.
  legal: { nameMax: 80, emailMax: 254, phoneMax: 30, sellerNameMax: 120, addressMax: 300 },
  // A complaint's text and the answer to it (P7-B.7), as the CHECK constraints on public.complaints.
  complaint: { bodyMax: 1000, noteMax: 500, listMax: 200 },
  // A review of a collected order (P7.5), as the CHECK constraints on public.store_reviews: its comment, the hours its
  // writer may change it (submit_review's 24 hours), the tags it may carry, and a café's report or an admin's decision.
  review: {
    commentMax: 500,
    editHours: 24,
    reasonMax: 200,
    tags: [
      'great_taste',
      'good_value',
      'quick',
      'friendly',
      'late',
      'cold',
      'wrong_item',
      'small_portion',
    ],
  },
  // A banner's posted slide (P7-B.4), as the CHECK constraints on public.announcements.
  announcement: { titleMax: 60, bodyMax: 200 },
  // An admin's note resolving a reconciliation exception (P5.10), as recon_exceptions.resolution_note's CHECK.
  recon: { noteMax: 500 },
} as const;

/**
 * Costs and expenses (P7.2; docs/CONFIGURATION.md, platform constants; the checks on menu_item_costs,
 * modifier_option_costs and store_expenses hold the same numbers): the most one unit may cost and one expense may be,
 * in paise, a note's length, and the most expenses one read returns.
 */
export const COST_LIMITS = {
  unitCostMaxPaise: 10_000_000,
  amountMaxPaise: 1_000_000_000,
  noteMax: 200,
  expenseListMax: 500,
} as const;

/** Most rows an admin reconciliation list returns (docs/CONFIGURATION.md, platform constant), newest first. */
export const ADMIN_RECON_LIST_MAX = 100;

/** Most unanswered complaints one customer may have with the grievance officer (docs/CONFIGURATION.md, platform constant). */
export const OPEN_COMPLAINTS_MAX = 5;

/** Photo uploads one complaint may start in a day (not counting failed ones): each completed one is a decode on the
 * single media worker, and an upload never attached is not the complaint's photo (security scan F9, 23 December 2026). */
export const COMPLAINT_PHOTO_UPLOADS_PER_DAY = 3;

/** Most stores `GET /api/stores` returns (docs/CONFIGURATION.md, platform constant); the list is not paginated. */
export const STORE_LIST_MAX = 200;

/**
 * Opening hours (docs/CONFIGURATION.md, platform constants): most intervals a day, most upcoming exceptions a store holds,
 * and how long and how far ahead one exception may be.
 */
export const HOURS_LIMITS = {
  intervalsPerDay: 6,
  upcomingExceptions: 50,
  // A closure or special day is a holiday or a term break, not a schedule: a year at most, booked two years ahead.
  exceptionMaxDays: 366,
  exceptionMaxDaysAhead: 730,
} as const;

/**
 * Pre-orders (docs/CONFIGURATION.md, platform constants; the order_windows checks hold the same numbers): a name's
 * length, the live pre-orders a store may have, the items in one, how many days before pickup orders may open or close,
 * and the most orders per run and portions per item.
 */
export const ORDER_WINDOW_LIMITS = {
  nameMax: 40,
  perStore: 50,
  items: 50,
  daysBeforeMax: 13,
  maxOrders: 10_000,
  maxQty: 10_000,
  fixedChoices: 20,
} as const;

/**
 * Most items the menu editor's list returns, and most a bulk edit or a reorder may name (docs/CONFIGURATION.md,
 * platform constant): archived items stay in the list, so it may run past MENU_ITEMS_MAX. PostgREST's own row cap
 * (1000) would cut it silently anyway.
 */
export const MANAGED_ITEMS_MAX = 1000;

/**
 * Most copies one template push may touch, items × stores (docs/CONFIGURATION.md, platform constant): one push is one
 * transaction with an audit row per copy, so a whole menu to every branch is split into a few pushes.
 */
export const TEMPLATE_PUSH_COPIES_MAX = 5000;

/**
 * Photo uploads (P3.3, docs/CONFIGURATION.md, platform constant): what a manager may upload. The media_uploads CHECK
 * constraints hold the same bounds.
 */
export const MEDIA_UPLOAD = {
  maxBytes: 8 * 1024 * 1024,
  /** Content type → the file extension its key gets. */
  types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' },
} as const;

export type MediaContentType = keyof typeof MEDIA_UPLOAD.types;

/**
 * What the worker makes of an uploaded photo (P3.3): WebP at these widths (never enlarged), from an original no wider
 * or taller than `maxSide`. 400w is the menu card's thumbnail, 900w the item sheet's photo. A private photo (a
 * complaint's) is one picture, wide enough to see what is wrong.
 */
export const MEDIA_VARIANTS = {
  widths: [400, 900],
  privateWidth: 1200,
  maxSide: 6000,
  webpQuality: 80,
} as const;

/**
 * A store's modifier groups (P3.2, PR 14; docs/CONFIGURATION.md, platform constants). The name and select bounds match
 * the CHECK constraints on public.modifier_groups and modifier_options; groupsPerStore reaches save_modifier_group as
 * p_max_groups. Deltas are whole rupees (the column allows ±₹10,000).
 */
export const MODIFIER_LIMITS = {
  groupsPerStore: 20,
  optionsPerGroup: 20,
  groupsPerItem: 20,
  nameMax: 40,
  selectMax: 20,
  deltaMax: 10000,
} as const;
