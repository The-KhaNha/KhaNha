/** ADMIN is the site-wide developer role (/admin), not a restaurant role. */
export type Role = 'CUSTOMER' | 'STAFF' | 'ADMIN';
export type OrderStatus =
  | 'PLACED'
  | 'PREPARING'
  | 'READY'
  | 'COLLECTED'
  | 'CANCELLED'
  | 'PENDING_PAYMENT'
  | 'AWAITING_ACCEPTANCE'
  | 'REJECTED'
  | 'EXPIRED'
  | 'ABANDONED';
export type PaymentStatus = 'PENDING' | 'PAID';
/** An online payment's state (P5.3), as the server's payment_state enum has it. */
export type PaymentState =
  'CREATED' | 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
export type ActorType = 'USER' | 'WORKER' | 'RECONCILER' | 'WEBHOOK' | 'SCHEDULER' | 'SYSTEM';
/** A role at one store (P2.2); the brand's owner is not a membership. */
export type StoreRole = 'MANAGER' | 'STAFF';

export interface User {
  id: string;
  name: string;
  email: string;
  /** The person proved the inbox (an emailed code, an email change, or Google): P15 part 03. */
  emailVerified: boolean;
  phone: string | null;
  role: Role;
  createdAt: string; // ISO
  /** The stores this account works at. */
  memberships: {
    storeId: string;
    storeSlug: string;
    storeName: string;
    role: StoreRole;
    /** Whether the store lets its STAFF change stock. Optional: a profile saved before the field lacks it. */
    staffCanEditStock?: boolean;
  }[];
  /** The brands this account owns: OWNER of every store of each. */
  ownedBrands: { id: string; name: string; slug: string }[];
  /** The phone number was shown to be this account's (a linked WhatsApp chat from it, P7-B.3a). Absent from a
   * profile persisted in `khanha_auth` before it. */
  phoneVerified?: boolean;
  /** A WhatsApp chat is linked, and order updates are on for it (P7-B.3a). Absent as phoneVerified is. */
  whatsapp?: { linked: boolean; updates: boolean };
}

/** A store's WhatsApp number as an admin sets it (GET/PATCH /api/admin/stores/.../whatsapp, P7-B.3a). */
export interface StoreWhatsApp {
  storeId: string;
  storeName: string;
  brandName: string;
  phoneNumberId: string | null;
  number: string | null;
  status: 'OFF' | 'PENDING' | 'LIVE';
  /** On the platform's shared KhaNha number (P16): used while the café has no LIVE number of its own. */
  shared: boolean;
}

/** POST /api/me/whatsapp/link-code: the link that opens the café's chat with the code typed in. */
/** GET /api/stores/:storeId/chats: one of the café's chats, any mode since P16 (P7-B.3b). Never the customer's number. */
export interface WhatsAppChat {
  id: string;
  /** The name WhatsApp shows for the customer; null when Meta sent none. */
  customerName: string | null;
  /** The order a "Report a problem" handed over with, and its pickup token. */
  orderId: string | null;
  orderToken: string | null;
  mode: 'BOT' | 'STAFF';
  lastInboundAt: string;
  handedOverAt: string | null;
  /** After this, WhatsApp will not deliver a reply (24 hours after the customer last wrote). */
  windowClosesAt: string;
  /** The chat's newest message, for the list's preview; null for a chat with none kept (P16). */
  lastMessage: WhatsAppChatPreview | null;
}

/** The newest message of a chat, as the chat list shows it (P16). */
export interface WhatsAppChatPreview {
  body: string;
  at: string;
  direction: 'IN' | 'OUT';
  fromBot: boolean;
  kind: WhatsAppMessageKind;
}

/** `tap`: a choice the customer tapped (its label); `other`: a kind shown as a label (a photo, a voice note). */
export type WhatsAppMessageKind = 'text' | 'tap' | 'other' | 'image' | 'sticker';
/** A customer's photo or sticker (P16 PR 06): being fetched, ready at its media URL, or not shown (failed, purged). */
export type WhatsAppMediaStatus = 'PENDING' | 'READY' | 'FAILED';

/** One message of a chat in the inbox: the customer's (IN) or the café's (OUT). */
export interface WhatsAppChatMessage {
  id: string;
  direction: 'IN' | 'OUT';
  body: string;
  createdAt: string;
  /** A staff reply whose send has no answer from Meta yet (running, or timed out): it may not have reached them. */
  pending: boolean;
  /** The bot's reply (OUT), kept since P16 so the café reads the whole chat. */
  fromBot: boolean;
  kind: WhatsAppMessageKind;
  /** `image` and `sticker` only; null for every other kind. READY: fetched from the chat's media URL. */
  mediaStatus: WhatsAppMediaStatus | null;
}

export interface WhatsAppLink {
  url: string;
  expiresAt: string;
}

/** A WhatsApp chat's cart, handed to the website once (POST /api/cart-handoffs/claim, P7-B PR 26). No prices. */
export interface CartHandoff {
  id: string;
  store: { id: string; slug: string; name: string };
  items: { itemId: string; quantity: number }[];
}

/** POST /api/orders/:id/whatsapp-link: linked in one tap, or a link code to send from the chat instead. */
export type OrderWhatsAppLink = { linked: true } | { linked: false; link: WhatsAppLink };

/** What a customer sees of a store's hours. `isOpen` is true for OPEN and CLOSING_SOON. */
export type OpenStateName = 'OPEN' | 'CLOSING_SOON' | 'CLOSED' | 'PAUSED' | 'UNAVAILABLE';

export interface Store {
  id: string;
  slug: string;
  name: string;
  brand: { id: string; name: string; slug: string };
  area: string | null;
  address: string | null;
  tagline: string;
  description: string;
  imageUrl: string | null;
  isOpen: boolean;
  openState: OpenStateName;
  /** The next change of state: the closing time while open, the next opening while closed; null when unknown. */
  nextChangeAt: string | null;
  /** Ready to show: "Closes at 9:00 PM", "Opens tomorrow at 8:00 AM", "Closed for Diwali". */
  openLabel: string | null;
  prepTimeMinMinutes: number;
  prepTimeMaxMinutes: number;
  /** The live wait for one typical item, queue included (P6.1); the two prep minutes above carry the same numbers. Copies cached before it were dropped by the v4 `CACHE_PREFIX`. */
  etaMinutes: { low: number; high: number };
  /** Minutes a READY order waits at the counter before it expires and the café is paid (P5.9); copies cached before it were dropped by the v10 `CACHE_PREFIX`. */
  pickupWindowMinutes: number;
  /** The store's cancellation policy (P5 PR 04); copies cached before it were dropped by the v3 `CACHE_PREFIX`. */
  cancellationPolicy: CancellationPolicy;
  /** The café's WhatsApp number while it is live, digits with the country code (P7-B.3a); v9 `CACHE_PREFIX`. */
  /**
   * The café's WhatsApp (P7-B.3a; P16): the number it answers on, its chat link (on the shared KhaNha number, the link
   * names the café), and whether it is the shared number. Null when it answers on none.
   */
  whatsapp: { number: string; chatUrl: string; shared: boolean } | null;
  /** Whether the café takes a note with an order (P7-B.5); a pre-order also needs its window to allow one. v13 `CACHE_PREFIX`. */
  allowOrderNotes: boolean;
  /** The café's stars from published reviews (P7.5); null while it has too few. v14 `CACHE_PREFIX`. */
  rating: StoreRating | null;
  /** The store's IANA zone: its pickup, cut-off and cancel times are shown in it (TODO 36). v17 `CACHE_PREFIX`. */
  timezone: string;
}

/** A café's shown stars (P7.5), to one decimal, over `count` published ratings. */
export interface StoreRating {
  value: number;
  count: number;
}

/** One pre-order run an item can be ordered for (P7-B.5). */
export interface PreorderRun {
  runId: string;
  /** The pre-order's name ("Ramen night"). */
  name: string;
  /** OPEN: taking orders now; UPCOMING: orders open at `opensAt`. */
  state: 'OPEN' | 'UPCOMING';
  opensAt: string;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
  /** Orders the run can still take; null: no limit. */
  ordersLeft: number | null;
  /** Units of this item it can still take; null: no limit. */
  itemLeft: number | null;
  /** false: made one fixed way; options are refused. */
  allowModifiers: boolean;
  /** false: no note on the order or its lines. */
  allowNotes: boolean;
  /** Whole rupees: the item's price on this run, the choices it is made with (`fixedChoices`) included. */
  price: number;
  /** The choices the run makes the item with when options are off ("Large"); empty otherwise. */
  fixedChoices: string[];
}

/** A pre-order's pickup, as an order or a quote carries it (P7-B.5). */
export interface OrderPreorder {
  runId: string;
  name: string;
  pickupFrom: string;
  pickupUntil: string;
}

/** A run on the board's Pre-orders lane (GET /api/stores/:storeId/order-window-runs). */
export interface StoreRun {
  id: string;
  windowId: string;
  name: string;
  pickupOn: string;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
  /** Its cutoff has passed: no more orders, and the batch can start. */
  closed: boolean;
  orders: { total: number; placed: number; preparing: number; ready: number };
}

/** What the kitchen cooks for a run: totals over its paid orders, most cooked first. */
export interface PrepList {
  runId: string;
  orders: number;
  items: {
    menuItemId: string;
    name: string;
    quantity: number;
    options: { group: string; name: string; quantity: number }[];
    notes: string[];
    /** Absent from an older API: `notes` shows instead. */
    noteGroups?: { note: string; quantity: number; tokens: string[] }[];
  }[];
}

export type PolicyStage = 'AWAITING_ACCEPTANCE' | 'PLACED' | 'PREPARING' | 'READY';

/** One rule of a policy; the first rule of the order's stage that matches wins. */
export interface PolicyRule {
  stage: PolicyStage;
  /** Matches only this many minutes after paying, or less; absent on the stage's last rule. */
  withinMinutesOfPayment?: number;
  customerMayCancel: boolean;
  /** Whole percent, 0–100. */
  refundPercent: number;
}

/** A cancellation policy as the customer reads it; version 0 is the platform default. */
export interface CancellationPolicy {
  version: number;
  template: 'FLEXIBLE' | 'STANDARD' | 'STRICT' | 'CUSTOM';
  /** The generated sentence shown at checkout. */
  summary: string;
  rules: PolicyRule[];
}

export interface StoreSummary extends Pick<
  Store,
  | 'id'
  | 'slug'
  | 'name'
  | 'tagline'
  | 'imageUrl'
  | 'area'
  | 'brand'
  | 'isOpen'
  | 'openState'
  | 'nextChangeAt'
  | 'openLabel'
  | 'rating'
> {
  /** Cuisine tag ids from `/api/config`'s `discovery.tags`, at most three (P12.1). */
  tags: string[];
  /** Where the café is, to four decimals (about 11 m); null when its owner has not set it (P12.2). */
  location: { lat: number; lng: number } | null;
  /** 0: too few collected orders in the last week; 1–3: the third of the listed stores it sits in (P12). */
  popularity: 0 | 1 | 2 | 3;
}

export type StoreStatus = 'DRAFT' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';

/** A store as its brand's owner and managers edit it (P3.1): any status, with its contact phone. */
export interface ManagedStore {
  id: string;
  slug: string;
  name: string;
  status: StoreStatus;
  isTemplate: boolean;
  area: string | null;
  address: string | null;
  contactPhone: string | null;
  /** The café's own WhatsApp number, one a person answers (P7-B.3b); digits with the country code. */
  supportWhatsappNumber: string | null;
  /** The store's live WhatsApp number, for its wa.me link and QR code; null unless LIVE. */
  whatsappNumber: string | null;
  /** The café's chat link, for its printed QR code (P16); null when it answers on no number. */
  whatsappChatUrl: string | null;
  tagline: string;
  description: string;
  imageUrl: string | null;
  createdAt: string;
  /** Cuisine tag ids (P12.1). */
  tags: string[];
  /** The café's location as stored, to five decimals; null when not set (P12.2). */
  location: { lat: number; lng: number } | null;
}

/** What a branch still lacks before it can be published; empty: ready. */
export type PublishMissing = 'address' | 'hours' | 'menu';

/** GET /api/stores/:storeId/manage: the store at any status, its brand and its go-live checklist. */
export interface ManageStoreResponse {
  store: ManagedStore;
  brand: { id: string; name: string; slug: string };
  missing: PublishMissing[];
}

/** One brand of GET /api/brands/mine: its branches (every status) and its template. */
export interface MyBrand {
  id: string;
  name: string;
  slug: string;
  /** ARCHIVED once the owner deleted the chain: listed read-only. */
  status: StoreStatus;
  template: ManagedStore | null;
  stores: ManagedStore[];
}

/** One weekly interval of GET /api/stores/:storeRef/hours; `HH:MM`, `closesAt` before `opensAt` runs past midnight. */
export interface StoreHours {
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  dayOfWeek: number;
  opensAt: string;
  closesAt: string;
}

export interface ScheduleException {
  id: string;
  startsOn: string;
  endsOn: string;
  kind: 'CLOSED' | 'SPECIAL_HOURS';
  opensAt: string | null;
  closesAt: string | null;
  label: string;
}

/** GET /api/stores/:storeRef/hours: the week, and the exceptions from today (store time) on. */
export interface StoreScheduleResponse {
  timezone: string;
  hours: StoreHours[];
  exceptions: ScheduleException[];
}

export interface MenuItem {
  id: string;
  category: string;
  name: string;
  description: string;
  price: number; // whole rupees
  /** null: no photo yet (an item made in the editor before its upload). */
  imageUrl: string | null;
  /**
   * An uploaded photo's WebP sizes for `<img srcset>`; null for a bundled photo. Optional: a menu persisted before the
   * field existed (khanha_cache) lacks it.
   */
  imageSrcSet?: string | null;
  /** The item's modifier groups, keys of MenuResponse.modifierGroups. Optional: a menu persisted before (khanha_cache). */
  modifierGroupIds?: string[];
  /**
   * null: not marked. Optional because a menu persisted before the field existed (khanha_cache) lacks it; read it as
   * `item.diet ?? null`.
   */
  diet?: Diet | null;
  /** Effective availability: false when the shop switched the item off OR its tracked stock ran out. */
  isAvailable: boolean;
  isPopular: boolean;
  sortOrder: number;
  /** Units left when the item tracks stock; null = not tracked (only the per-order cap applies). */
  stockQuantity: number | null;
  /** The runs this item can be pre-ordered for, soonest pickup first; null: not a pre-order item (P7-B.5; v13 `CACHE_PREFIX`). */
  preorder: PreorderRun[] | null;
  /** The share of published thumbs that are up, 0–100 (P7.5); null while there are too few. v14 `CACHE_PREFIX`. */
  likedPercent: number | null;
}

export type Diet = 'VEG' | 'NON_VEG' | 'EGG';

/** An item in the menu editor (GET /api/stores/:storeId/menu-items): archived ones too, with the raw switch. */
export interface ManagedMenuItem extends MenuItem {
  /** The switch alone; `isAvailable` also counts stock. */
  isEnabled: boolean;
  archivedAt: string | null;
  /** The template item this one was copied from (lineage); null for a branch's own. Optional: older answers lack it. */
  templateItemId?: string | null;
  /** Extra minutes this item takes on top of the base wait (0-60); the owner's editor only, not in the public menu. */
  prepOffsetMinutes: number;
}

export interface MenuCategory {
  name: string;
  items: MenuItem[];
}

export interface MenuResponse {
  /**
   * The store's cart limits, handed to the cart by useMenu; optional because a menu persisted by an older build lacks
   * it (the cart then keeps config/fallbacks.json `storeDefaults`).
   */
  rules?: { maxQuantityPerItem: number; lowStockThreshold: number };
  store: Store;
  popular: MenuItem[];
  categories: MenuCategory[];
  /** Every modifier group the items offer, once. Optional: a menu persisted before the field existed. */
  modifierGroups?: Record<string, ModifierGroup>;
  /** The store banner's slides, in display order (P7-B.4); absent while the server's `announcements` flag is off. */
  banner?: BannerSlide[];
}

/** GET /api/stores: the active stores, and the platform's notices (absent while the flag is off). */
export interface StoreListResponse {
  stores: StoreSummary[];
  banner?: BannerSlide[];
}

/** A posted slide's kind, then the automatic ones the server works out. */
export type BannerSlideKind =
  | 'SPECIAL'
  | 'HOLIDAY'
  | 'ANNOUNCEMENT'
  | 'PROMOTION'
  | 'CLOSING_SOON'
  | 'OPEN_LATE'
  | 'PREORDER'
  | 'NEW'
  | 'TRENDING';

/** One banner slide, built by the server: the client shows it as it comes, in this order. */
export interface BannerSlide {
  /** A posted slide's id (what a dismissal remembers); `auto:<KIND>` or `run:<id>` for an automatic one. */
  id: string;
  kind: BannerSlideKind;
  title: string;
  body: string | null;
  /** A posted slide's photo; null: a text slide. */
  imageUrl: string | null;
  /** Its action opens this item of the menu; null: none. */
  menuItemId: string | null;
  /** A PREORDER slide's run. */
  orderWindowRunId: string | null;
}

/** A posted slide in its editor (GET …/announcements): the ones not yet ended. */
export interface Announcement {
  id: string;
  kind: 'SPECIAL' | 'HOLIDAY' | 'ANNOUNCEMENT' | 'PROMOTION';
  title: string;
  body: string | null;
  imageUrl: string | null;
  menuItemId: string | null;
  position: number;
  startsAt: string;
  /** null: until it is taken down. */
  endsAt: string | null;
  createdAt: string;
}

/** A choice on an item (server ModifierGroupDto): "Size" (choose 1), "Add-ons" (up to 3). */
export interface ModifierGroup {
  id: string;
  name: string;
  /** 0: optional. */
  minSelect: number;
  maxSelect: number;
  options: {
    id: string;
    name: string;
    /** Whole rupees, may be negative. */
    priceDelta: number;
    isDefault: boolean;
    isAvailable: boolean;
  }[];
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  /** Photo of the menu item. Optional so orders served before the API added it still render (cream placeholder). */
  imageUrl?: string | null;
  /** The item's own price before its options (`unitPrice` includes them); null or absent on older orders. */
  baseUnitPrice?: number | null;
  /**
   * The options the line was made with (P3.2). Optional: absent from a server before them. `optionId` (absent before
   * it was added, null once the option was deleted) is what a reorder re-adds.
   */
  modifiers?: {
    optionId?: string | null;
    groupName: string;
    optionName: string;
    priceDelta: number;
  }[];
  /** The customer's note on this line (P7-B.5); v13 `CACHE_PREFIX`. */
  note: string | null;
}

/** One refund of an order (P5.7). `reference` is the provider's, for the customer's bank, once processed. */
export interface Refund {
  amountPaise: number;
  state: 'REQUESTED' | 'PROCESSING' | 'PROCESSED' | 'MANUAL_REVIEW';
  reason:
    | 'REJECTED_BY_STORE'
    | 'ACCEPTANCE_TIMEOUT'
    | 'STOCK_UNAVAILABLE'
    | 'SLA_BREACH'
    | 'STORE_CANCELLED'
    | 'CUSTOMER_CANCELLED'
    | 'LATE_PAYMENT';
  reference: string | null;
  requestedAt: string;
  processedAt: string | null;
}

/**
 * Where a PLACED order stands in the kitchen's line (P7-B.8): its place, from 0, and the neighbours it is cooked with.
 * `quantity` counts the batch's units of that dish (ITEM) or category (CATEGORY).
 */
export interface OrderPrep {
  position: number;
  batch: { kind: 'ITEM' | 'CATEGORY'; label: string; quantity: number } | null;
}

export interface Order {
  id: string;
  orderNumber: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  total: number;
  customerName: string;
  /**
   * Whether the customer left a number: the board offers Call only then (P6.4). The number itself is never in an order
   * payload (removed in P6 PR 5): staff read it through reveal-phone, audited.
   */
  hasPhone: boolean;
  note: string | null;
  estimatedReadyAt: string;
  createdAt: string;
  updatedAt: string;
  store: { id: string; name: string; slug: string; timezone: string };
  items: OrderItem[];
  /** While the order waits for payment, when its hold ends and its stock goes back; null otherwise. */
  holdExpiresAt: string | null;
  /** The order's online payment (P5.3); null for an order with none (paid before P5, or not yet attached). */
  payment: { state: PaymentState; provider: string } | null;
  /** While AWAITING_ACCEPTANCE, when the store's time to answer ends (ISO); null otherwise. */
  acceptanceDeadline: string | null;
  /** On a REJECTED order, why: a `RejectReason` or `ACCEPTANCE_TIMEOUT`; on a CANCELLED one, `CUSTOMER_CANCELLED` or the store's `RejectReason`; null for older orders. */
  statusReason: RejectReason | 'ACCEPTANCE_TIMEOUT' | 'CUSTOMER_CANCELLED' | null;
  /** The time the café promised at payment (P5.9; `estimatedReadyAt` carries the same); null for older orders. */
  promisedReadyAt: string | null;
  /** When the café was found late (past its promise and grace): the customer may cancel for a full refund. */
  slaBreachedAt: string | null;
  /** When staff marked it ready; null before. */
  readyAt: string | null;
  /** Until when a READY order waits at the counter; then it expires and the café is paid. Null before READY. */
  pickupDeadline: string | null;
  /** A pre-order's run and pickup window (P7-B.5), shown instead of the ETA; null for an ordinary order. v13 `CACHE_PREFIX`. */
  preorder: OrderPreorder | null;
  /** The order's refunds, oldest first (P5.7); empty for an order never refunded. */
  refunds: Refund[];
  /**
   * The order's pickup (P6.2), from placement; null for an order placed before tokens. `token` (482) is public.
   * `code` and `qrPayload` are the owner's alone, only while READY or EXPIRED and where codes are on.
   */
  pickup: { token: string; code: string | null; qrPayload: string | null } | null;
  /** Only in a store's board list: the order's place in the kitchen (P7-B.8); null once it is not PLACED. */
  prep?: OrderPrep | null;
  /** Only for the order's owner (P7.5): their review, or until when they may write one; null when they may not. */
  review?: OrderReview | null;
}

/** The owner's review of an order (its fields as on Review), or (`id: null`) none yet and they may write one until `until`. */
export type OrderReview =
  | Pick<Review, 'id' | 'rating' | 'comment' | 'tags' | 'items' | 'editableUntil'>
  | { id: null; until: string };

/**
 * One moment in an order's life (P6.4), oldest first. `by` is a member's first name, `customer` or `system` on the
 * board; `you`, `store` or `system` for the order's owner. Events are kept 30 days: an older order has none.
 */
export interface OrderTimelineEntry {
  type:
    | 'placed'
    | 'awaiting_acceptance'
    | 'accepted'
    | 'rejected'
    | 'preparing'
    | 'ready'
    | 'collected'
    | 'cancelled';
  at: string;
  by: string;
}

/** The owner may cancel now: until `until`, or, when it is null, for as long as the order is in this status. */
export interface OrderCancel {
  until: string | null;
  /** What comes back if they cancel now, in paise, and its share of the total (0–100); both from the order's policy snapshot. */
  refundPaise: number;
  refundPercent: number;
}

/** One order with its timeline (GET /api/orders/:id, GET /api/stores/:storeId/orders/:orderId). */
export interface OrderDetail extends Order {
  timeline: OrderTimelineEntry[];
  /** Set while the owner may cancel the order themselves, as of this answer; always null for the store. */
  cancel: OrderCancel | null;
}

/** POST …/orders/:orderId/reveal-phone (P6.4): null when the customer left no number. */
export interface RevealPhone {
  phone: string | null;
}

/** GET /api/stores/:storeId/features (P6.4): the client-visible flags for this store and caller. */
export interface StoreFeatures {
  features: Record<string, boolean>;
}

/** GET /api/stores/:storeRef/display (P6.2): the counter screen. Tokens only: no names, no order ids. */
export interface StoreDisplay {
  storeName: string;
  /** The tokens of the store's READY orders, the longest-waiting first. */
  ready: string[];
}

/** What POST .../collect takes: the code (typed or scanned) the customer showed, or a hand-over checked by name. */
export type CollectInput = { method: 'QR' | 'CODE'; code: string } | { method: 'MANUAL' };

/** How the customer is sent to pay: a plain URL, or a session the provider's browser SDK opens. */
export type CheckoutSession =
  | { mode: 'redirect'; url: string }
  | { mode: 'sdk'; provider: 'cashfree'; sessionId: string; environment: 'sandbox' | 'production' }
  | {
      mode: 'sdk';
      provider: 'razorpay';
      keyId: string;
      orderId: string;
      returnUrl: string;
      /** The customer's checkout details, filled into the popup so it does not ask for them again. */
      prefill?: { name?: string; contact?: string };
    };

/** POST /api/checkout: the order waiting for payment, and where the customer pays it. */
export interface Checkout {
  order: Order;
  /** null when the order no longer waits for payment (a replay of a checkout already paid). */
  payment: {
    provider: string;
    session: CheckoutSession;
    /** When the hold ends: the customer must pay before then. */
    expiresAt: string;
  } | null;
}

/** Sent with errors about ONE cart line (INSUFFICIENT_STOCK, ITEM_UNAVAILABLE, ITEM_NOT_FOUND) so the UI can point at it. */
export interface ApiErrorDetails {
  menuItemId?: string;
  name?: string;
  /** How many can still be ordered; 0 = sold out, unavailable or gone from the menu. */
  available?: number;
  /** VALIDATION_ERROR, EMAIL_TAKEN: the request field at fault, for a form to show the message on it. */
  field?: string;
  /** VALIDATION_ERROR on a list body (menu import): each refused entry's index and why. */
  rows?: { index: number; message: string }[];
  /** IDEMPOTENCY_KEY_REUSED: the order the earlier attempt already placed. */
  orderId?: string;
  orderNumber?: number;
  /** Shapes added since P1 carry a `kind`; the ones above predate it and are told apart by `code`. */
  kind?:
    | 'favouritesLimit'
    | 'rateLimit'
    | 'storeClosed'
    | 'storePaused'
    | 'storeNotReady'
    | 'uploadInvalid'
    | 'menuFull'
    | 'rows'
    | 'verification'
    | 'policyChanged'
    | 'ordersOpen';
  /** POLICY_CHANGED: the store's policy now, which the next Pay agrees to. */
  version?: number;
  summary?: string;
  /** ORDERS_OPEN: how many orders of the branch are not finished or have a refund still going through. */
  count?: number;
  /** MENU_FULL: the most live items a store may have. */
  max?: number;
  /** STORE_CLOSED: when the store next opens, when known. */
  nextChangeAt?: string;
  /** STORE_PAUSED: when the pause ends, or null when it lasts until someone resumes. */
  pausedUntil?: string | null;
  /** UPLOAD_INVALID: which rule a photo upload broke. */
  reason?: 'type' | 'sizeMismatch' | 'content' | 'notUploaded' | 'state';
  /** STORE_NOT_READY: what a store still needs before it can be published: 'address', 'hours', 'menu'. */
  missing?: string[];
  /** RATE_LIMITED: seconds until the window resets, the same number as the Retry-After header. */
  retryAfterSeconds?: number;
  /** VERIFICATION_REQUIRED: what the account must still prove before it may order (P15 parts 06 and 08). */
  email?: boolean;
  phone?: boolean;
}

export interface ApiErrorEnvelope {
  error: { code: string; message: string; details?: ApiErrorDetails };
}

/** A store's own limits (GET/PATCH /api/stores/:storeId/settings), edited by its manager or owner. */
/** One person on a store's team (GET /api/stores/:storeId/members). */
export interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: StoreRole;
  joinedAt: string;
}

/** An open invite; one past `expiresAt` can no longer be accepted. */
export interface Invite {
  id: string;
  email: string;
  role: StoreRole;
  expiresAt: string;
  createdAt: string;
}

/** An open owner invite (P7.4a); its token is in the create response only. */
export interface BrandInvite {
  id: string;
  email: string;
  expiresAt: string;
  createdAt: string;
}

/** One brand on the admin's Restaurants list (GET /api/admin/brands). */
export interface AdminBrand {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  /** ARCHIVED once its owner, or an admin for a chain with no owner, archived it. */
  status: StoreStatus;
  /** Branches, the template not counted. */
  branchCount: number;
  owner: { id: string; name: string; email: string } | null;
  /** The open invite, when there is one (even an expired one, until it is closed). */
  invite: BrandInvite | null;
}

/** One store on the admin's Stores list (GET /api/admin/stores). */
export interface AdminStore {
  id: string;
  name: string;
  slug: string;
  brand: { id: string; name: string };
  status: StoreStatus;
  /** The reason given with the last suspend, restore or archive; null until an admin moved it. */
  statusReason: string | null;
  statusChangedAt: string | null;
  /** What it still lacks before it could be published; empty: ready. */
  missing: PublishMissing[];
}

export interface AdminStorePage {
  stores: AdminStore[];
  nextCursor: number | null;
}

/** An order on an admin's support view: the board's order with nothing about the customer's number. */
export type AdminViewOrder = Omit<Order, 'hasPhone'>;

/** GET /api/admin/stores/:storeId/view: read-only, and each open is audited. */
export interface AdminStoreView {
  store: ManagedStore;
  brand: { id: string; name: string; slug: string };
  menu: ManagedMenuItem[];
  board: AdminViewOrder[];
}

/** GET /api/admin/staging/team (staging only): who can be put on a team, and where. */
export interface StagingTeam {
  people: { id: string; name: string; email: string; role: Role }[];
  /** Every store but brand templates, with its brand's name. */
  stores: { id: string; name: string; brandName: string }[];
}

/** PUT /api/admin/staging/team: OWNER is the store's brand owner; MANAGER and STAFF are store members. */
export interface StagingTeamAssignment {
  userId: string;
  storeId: string;
  role: 'OWNER' | StoreRole;
}

export interface StoreSettings {
  maxQuantityPerItem: number;
  lowStockThreshold: number;
  staffOrderListLimit: number;
  /** Minutes before closing at which the store stops taking orders; 0 = until it closes. */
  lastOrderMinutesBeforeClose: number;
  /** The wait time (P6.1): minutes, except `etaParallelOrders` (orders made at once). */
  etaBaseMinutes: number;
  etaExtraItemMinutes: number;
  etaParallelOrders: number;
  etaQueueMinutes: number;
  etaBufferMinutes: number;
  etaMaxMinutes: number;
  /** Orders placed within this many minutes are lined up alike dishes together (P7-B.8); 0 = oldest first. */
  prepGroupMinutes: number;
  /** Whether STAFF may change stock here (P3.5); managers and the owner always may. */
  staffCanEditStock: boolean;
  /** "Message the café" on WhatsApp may hand a chat to the staff inbox (P7-B.3b). */
  whatsappInboxEnabled: boolean;
  /** The banner's automatic slides this café switched off (P7-B.4). */
  bannerAutoOff: ('CLOSING_SOON' | 'OPEN_LATE' | 'PREORDER' | 'NEW' | 'TRENDING')[];
  /** When the store is asked to accept a paid order (P5.5; flag `acceptance_flow`): never, only with a stock-tracked item, or always. */
  acceptanceMode: AcceptanceMode;
  /** Seconds the store has to answer before the order is rejected and refunded: 60 to 900. */
  acceptanceTimeoutSeconds: number;
  /** Minutes past its promise at which an order counts as late: 0 to 60. */
  slaBufferMinutes: number;
  /** Minutes a READY order waits at the counter before it expires and the café is paid: 10 to 240. */
  pickupWindowMinutes: number;
  /** Whether customers may add a note to an order and its lines (P7-B.5). */
  allowOrderNotes: boolean;
}

export type AcceptanceMode = 'AUTO' | 'LIMITED_ITEMS' | 'ALL';

/** Why a store rejected an order (POST …/reject); a rejected order's `statusReason` also holds `ACCEPTANCE_TIMEOUT`. */
export type RejectReason = 'OUT_OF_STOCK' | 'TOO_BUSY' | 'CLOSING' | 'OTHER';

/** GET /api/stores/:storeId/stock: the live items and the store's low-stock threshold. */
export interface StockList {
  items: ManagedMenuItem[];
  lowStockThreshold: number;
}

/** One hand-made stock change (GET /api/stores/:storeId/stock-movements). Sales are not movements. */
export interface StockMovement {
  id: number;
  menuItemId: string;
  /** Units added (negative: removed); null when tracking started or stopped. */
  delta: number | null;
  /** Stock after the change; null: no longer tracked. */
  resultingQuantity: number | null;
  reason: 'MANUAL_SET' | 'MANUAL_ADJUST' | 'WASTE';
  /** Who made it; null for a system change or a deleted account. */
  actor: { id: string; name: string } | null;
  createdAt: string;
}

/** Site-wide limits edited on the admin dashboard. */
export interface SiteSettings {
  customerOrderHistoryLimit: number;
  /** Most lines one order may have. */
  maxLinesPerOrder: number;
  /** Poll intervals in ms: one order's page, the customer's order list, the staff board. */
  orderPollMs: number;
  ordersPollMs: number;
  staffBoardPollMs: number;
  /** The share of page loads (0–100) whose errors the client reports. */
  clientErrorSamplePercent: number;
  /** The highest fee (0–100%) a cancellation policy may keep. */
  maxCancellationFeePercent: number;
  /** How long after paying a customer may still cancel for free at a store on the Standard policy (1–60 minutes). */
  standardCancelMinutes: number;
  /** How long a checkout keeps its stock while the customer pays, in seconds (120–1800). */
  holdTtlSeconds: number;
  /** The platform's share of an order, in basis points (0–5000). */
  defaultCommissionBps: number;
  /** How long after collection a customer may report an order to its store, in hours (1–168). */
  complaintWindowHours: number;
  /** Upheld complaints in 30 days (0–20) above which a customer's next ones go to an admin. */
  complaintReviewLimit: number;
  /** How many days after collection a customer may rate an order (1–30). */
  reviewWindowDays: number;
  ratingMinCount: number;
  ratingPriorMean: number;
  ratingPriorWeight: number;
  /** How many weeks ahead each pre-order's runs are made (1–12). */
  orderWindowHorizonWeeks: number;
  /** Minutes before a pre-order's pickup its customers are reminded (5–240). */
  pickupReminderMinutes: number;
  /** WhatsApp templates sent per calendar month (UTC) across every café (P7-B.3a); 0 sends none. */
  whatsappMonthlyTemplateCap: number;
  /** Unpaid checkouts one customer may hold at once (1–50; security scan F6). */
  maxPendingCheckouts: number;
  /** Discovery (P12): how far "Near you" reaches (1–50 km); the ranking's weights in percent, summing to 100. */
  discoveryRadiusKm: number;
  storeRankWeightDistance: number;
  storeRankWeightRating: number;
  storeRankWeightPopularity: number;
  /** Stores one account may keep in My restaurants (1–200). */
  maxFavouriteStores: number;
  /** The banner (P7-B.4): posted slides per store (1–10), slides on one banner (1–8), "new" for this many days (1–30), and
   * trending over this many minutes (30–720) from this many orders (2–100). */
  maxActiveAnnouncements: number;
  maxBannerSlides: number;
  newItemDays: number;
  trendingWindowMinutes: number;
  trendingMinOrders: number;
  /** Orders an item needs to be one of a customer's usuals (1–10), and the days over which an old order fades (7–180). */
  usualsMinOrders: number;
  usualsHalfLifeDays: number;
  /** The oldest client version the API serves; older clients get 426 CLIENT_OUTDATED. */
  minClientVersion: string;
  /** The /policies page's details (P7-B.7); "" when not set, and the page then leaves it out. */
  grievanceOfficerName: string;
  grievanceOfficerDesignation: string;
  grievanceOfficerEmail: string;
  grievanceOfficerPhone: string;
  sellerLegalName: string;
  sellerAddress: string;
  supportEmail: string;
  updatedAt: string;
}

/** POST /api/checkout (P5.3): the cart, the pickup details, and the policy version the customer was shown. */
export interface CheckoutInput {
  /** The store the cart belongs to; without it the API picks the one active store. */
  storeId?: string;
  /** `expectedUnitPrice`: the rupee price the cart shows; a different current price is 409 PRICE_CHANGED. */
  items: {
    menuItemId: string;
    quantity: number;
    expectedUnitPrice?: number;
    /** The options chosen for the line (P3.2). */
    modifierOptionIds?: string[];
    /** The line's own note (P7-B.5), where the store and the run take notes. */
    note?: string;
  }[];
  customerName: string;
  customerPhone: string;
  note?: string;
  /** One UUID per checkout attempt, resent on retry: the server answers with the checkout it already started for it. */
  idempotencyKey: string;
  /** The version of the store's cancellation policy shown with Pay; another version now is 409 POLICY_CHANGED. */
  policyVersion: number;
  /** The pre-order run the cart is for (P7-B.5); left out for an ordinary order. */
  windowRunId?: string;
  /** The WhatsApp chat's cart this order came from (P7-B PR 26): its order page then offers the chat's link. */
  handoffId?: string;
}

/** POST /api/checkout/quote (P6.1): what placing this cart now would cost and promise; nothing is held. */
export interface CheckoutQuote {
  /** Whole rupees. */
  total: number;
  /** `high` is the time the order would be promised. */
  etaMinutes: { low: number; high: number };
  cancellationPolicy: CancellationPolicy;
  /** For a pre-order cart, the run it would be placed for (P7-B.5); null otherwise. */
  preorder: OrderPreorder | null;
  /** Payments off at this store (flag `pay_at_counter`, never on production): no payment step, paid at the counter.
   * Absent from a server before it. */
  payAtCounter?: boolean;
}

/** GET /api/config (server ConfigDto). Until it loads, config/fallbacks.json stands in (features/config/useConfig). */
export interface Config {
  serverVersion: string;
  minClientVersion: string;
  features: Record<string, boolean>;
  payment: { provider: string; publicKey: string | null } | null;
  limits: {
    maxLinesPerOrder: number;
    /** The highest fee (0–100%) a store's cancellation policy may keep (P5.8); the policy editor hides it at 0. */
    maxCancellationFeePercent: number;
  };
  /** Poll intervals in ms: one order's page, the customer's order list, the staff board. */
  polling: { orderMs: number; ordersMs: number; staffBoardMs: number };
  session: { idleDays: number };
  /** The share of page loads (0–100) that report their errors to POST /api/client-errors. */
  clientErrors: { samplePercent: number };
  /** Web Push's VAPID public key; null when push is not configured (P6.3). */
  push: { publicKey: string } | null;
  /** What the public /policies page needs (P7-B.7): site settings, "" for a detail no admin has typed in. */
  legal: {
    /** The Standard policy's free minutes after ordering. */
    standardCancelMinutes: number;
    officerName: string;
    officerDesignation: string;
    officerEmail: string;
    officerPhone: string;
    sellerName: string;
    sellerAddress: string;
    supportEmail: string;
  };
  /** The home page's search and "Near you" (P12): the radius, the ranking's weights in percent, the cuisine tags. */
  discovery: {
    radiusKm: number;
    rankWeights: { distance: number; rating: number; popularity: number };
    tags: { id: string; label: string }[];
  };
}

/** GET /api/me/favourite-stores (P12.3): the caller's kept stores, newest first, and the ones to suggest keeping. */
export interface FavouriteStores {
  storeIds: string[];
  suggestedStoreIds: string[];
}

/** A customer's complaint (P7-B.7), as they see it themselves. */
export interface Complaint {
  id: string;
  /** The order it is about; null for one about no single order. */
  order: { id: string; orderNumber: number; pickupToken: string | null; storeName: string } | null;
  kind: 'WRONG_ITEM' | 'MISSING_ITEM' | 'QUALITY' | 'LATE' | 'REFUND' | 'OTHER';
  body: string;
  /** OPEN: with the café. ESCALATED: with the platform. RESOLVED: answered. */
  status: 'OPEN' | 'ESCALATED' | 'RESOLVED';
  /** The answer, once there is one. */
  resolution: 'PUT_RIGHT' | 'DECLINED' | null;
  resolutionNote: string | null;
  /** Its photo, from GET /api/complaints/:id/photo once READY; FAILED may be sent again. Null without one. */
  photo: 'PROCESSING' | 'READY' | 'FAILED' | null;
  createdAt: string;
  resolvedAt: string | null;
}

/** The same complaint for who handles it: the store's managers and owner, or an admin. */
export interface HandledComplaint extends Complaint {
  customerName: string;
  /** Why it is an admin's; null while it is the store's. */
  escalationReason: 'GRIEVANCE_OFFICER' | 'REVIEW_LIMIT' | 'REFUND_ASKED' | 'STORE_TIMEOUT' | null;
  /** What the store told the admin when it asked for a refund. */
  storeNote: string | null;
}

/** One of the caller's notifications (server NotificationDto). */
export interface Notification {
  id: string;
  /** The template: 'order.confirmed', 'order.new', 'order.ready', 'order.cancelled', or a 'complaint.*' one. */
  type: string;
  title: string;
  body: string;
  /** Where a tap leads, an app path. */
  path: string;
  read: boolean;
  createdAt: string;
}

/** GET /api/me/notifications (server NotificationsPageDto). */
export interface NotificationsPage {
  notifications: Notification[];
  /** Pass as `cursor` for the next page; null on the last. */
  nextCursor: string | null;
}

/** POST /api/me/push-subscriptions (server PushSubscriptionDto): the id to DELETE when push is turned off. */
export interface PushSubscription {
  id: string;
}

/** One audit_log row (server AuditEntryDto). */
export interface AuditEntry {
  id: number;
  occurredAt: string;
  actorType: ActorType;
  actorId: string | null;
  actorRole: string | null;
  storeId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  changes: Record<string, [unknown, unknown]> | null;
  reason: string | null;
  requestId: string | null;
}

/** GET /api/stores/:storeId/audit (server AuditPageDto). */
export interface AuditPage {
  entries: AuditEntry[];
  nextCursor: number | null;
}

/** One row of the admin's audit read (server AdminAuditEntryDto): the actor named. */
export interface AdminAuditEntry extends AuditEntry {
  /** 'Deleted customer' for an erased account; null for a system actor or a missing profile row. */
  actorName: string | null;
}

/** GET /api/admin/audit (server AdminAuditPageDto). */
export interface AdminAuditPage {
  entries: AdminAuditEntry[];
  nextCursor: number | null;
}

/** Who a flag is narrowed to (server flagRulesSchema); a missing key narrows nothing. */
export interface FlagRules {
  storeIds?: string[];
  roles?: Role[];
  percent?: number;
}

/** One feature_flags row (server FeatureFlagDto), for the admin's Feature switches. */
export interface FeatureFlag {
  key: string;
  description: string;
  enabled: boolean;
  clientVisible: boolean;
  /** Null when the stored rules do not parse: the flag is then off for everyone, whatever `enabled` says. */
  rules: FlagRules | null;
  /** The rule kinds this flag can honour; the server refuses any other. */
  supportedRules: ('storeIds' | 'roles' | 'percent')[];
  updatedAt: string;
  updatedBy: string | null;
  /** Their name, for the switches screen; null when `updatedBy` is. */
  updatedByName: string | null;
}

/** How to send a photo's bytes (POST …/media/uploads): a form for the bucket, or a PUT to the API (local storage). */
export interface UploadTarget {
  method: 'POST' | 'PUT';
  url: string;
  /** The bucket form's fields, sent before the file. */
  fields?: Record<string, string>;
  /** Headers the PUT must carry. */
  headers?: Record<string, string>;
}

/** A photo upload (server MediaUploadDto): processed by the worker into WebP variants. */
export interface MediaUpload {
  id: string;
  status: 'PENDING' | 'UPLOADED' | 'PROCESSED' | 'FAILED';
  contentType: string;
  byteSize: number;
  /** The largest variant once PROCESSED; the original before. */
  url: string;
  variants: { width: number; height: number; url: string }[] | null;
  /** Why it FAILED, ready to show ("not a photo"). */
  failure: string | null;
  createdAt: string;
}

/** One dated occurrence of a pre-order (P7-B.5); instants are ISO, the day is the store's. */
export interface OrderWindowRun {
  id: string;
  pickupOn: string;
  opensAt: string;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
  skipped: boolean;
  /** A manager moved or skipped this run alone; editing the pre-order leaves it as it is. */
  changed: boolean;
  orderCount: number;
  /** The run as it stands, store-local: where its editor starts. */
  local: OrderWindowRunLocal;
}

/** A run's opening, cutoff and pickup in the store's clock, in the pre-order's own terms (days before its pickup day). */
export interface OrderWindowRunLocal {
  opensDaysBefore: number;
  opensAt: string;
  cutoffDaysBefore: number;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
}

export interface OrderWindowItem {
  menuItemId: string;
  /** The most portions per run; null for no limit. */
  maxQty: number | null;
  /** The choice the batch is cooked with when customers may not pick options. */
  fixedOptionIds: string[];
}

/** A store's pre-order as Manage edits it: store-local days and times (HH:MM), its items and its next runs. */
export interface OrderWindow {
  id: string;
  name: string;
  /** ISO weekdays (1 = Monday) it repeats on; empty for a one-off on `onceOn`. */
  repeatWeekdays: number[];
  onceOn: string | null;
  opensDaysBefore: number;
  /** Null for a one-off that took orders from the moment it was saved. */
  opensAt: string | null;
  cutoffDaysBefore: number;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
  maxOrders: number | null;
  allowModifiers: boolean;
  allowNotes: boolean;
  items: OrderWindowItem[];
  runs: OrderWindowRun[];
}

/** One of the caller's usual items at a store (GET /api/me/stores/:storeId/usuals), best first. */
export interface Usual {
  menuItemId: string;
  /** Collected orders of theirs that held it, in the last 90 days. */
  orderCount: number;
}

/** The caller's review of one order (POST /api/orders/:id/review). */
export interface Review {
  id: string;
  orderId: string;
  /** Stars for the café, 1–5. */
  rating: number;
  comment: string | null;
  /** From VALIDATION.review.tags. */
  tags: string[];
  /** A thumb for each rated order line. */
  items: { orderItemId: string; liked: boolean }[];
  /** FLAGGED: waiting for an admin, counted nowhere yet; HIDDEN: taken down by an admin. */
  status: 'PUBLISHED' | 'FLAGGED' | 'HIDDEN';
  createdAt: string;
  updatedAt: string;
  /**
   * Until when the customer may still change it: the earlier of createdAt + LIMITS.review.editHours and the order's
   * collection + reviewWindowDays.
   */
  editableUntil: string;
}

/** The body of POST /api/orders/:id/review. */
export interface ReviewInput {
  rating: number;
  comment?: string;
  tags?: string[];
  items?: Review['items'];
}

/**
 * What a store did over a day, a month or a whole range (P7.1; docs/ANALYTICS.md). Money in paise. A month, a range
 * and a brand's sum carry null for the averages, the 90th percentile and the different customers: days cannot be added
 * up for those.
 */
export interface AnalyticsFigures {
  ordersPaid: number;
  ordersCollected: number;
  ordersExpired: number;
  ordersCancelled: number;
  ordersRejected: number;
  grossSalesPaise: number;
  refundsPaise: number;
  netSalesPaise: number;
  commissionPaise: number;
  avgAcceptSeconds: number | null;
  avgPrepMinutes: number | null;
  p90PrepMinutes: number | null;
  slaBreaches: number;
  uniqueCustomers: number | null;
  newCustomers: number;
  ratingCount: number;
  /** The published ratings' average (1–5); null with none. */
  rating: number | null;
}

/** One day (`period` YYYY-MM-DD) or one calendar month (YYYY-MM, only its days in the range) of a store's summary. */
export interface AnalyticsSummaryRow extends AnalyticsFigures {
  period: string;
}

/** `GET /api/stores/:storeId/analytics/summary`: every day (or month) of the range, a day without orders as zeros. */
export interface AnalyticsSummary {
  from: string;
  to: string;
  granularity: 'day' | 'month';
  rows: AnalyticsSummaryRow[];
  totals: AnalyticsFigures;
}

/** One dish over a range (`GET …/analytics/items`), named as it is now. */
export interface AnalyticsItem {
  menuItemId: string;
  name: string;
  qtySold: number;
  grossSalesPaise: number;
  /** Portions on orders refunded in full. */
  qtyRefunded: number;
}

/** One clock hour (0–23, the café's time) over a range (`GET …/analytics/hours`). */
export interface AnalyticsHour {
  hour: number;
  orders: number;
  /** Null when no order of that hour has a preparation time. */
  avgPrepMinutes: number | null;
}

/** One business day of the store's payable (`GET …/analytics/payouts`). */
export interface AnalyticsPayoutDay {
  date: string;
  /** Held for the store: its share of settled orders and kept cancellation fees. */
  creditedPaise: number;
  /** Paid out to the store or reversed. */
  debitedPaise: number;
}

/** `GET …/analytics/payouts`: every day of the range, and what the store is owed now. */
export interface AnalyticsPayouts {
  from: string;
  to: string;
  balancePaise: number;
  days: AnalyticsPayoutDay[];
}

/** One branch's sum over the range in a brand's summary. */
export interface AnalyticsBranch extends AnalyticsFigures {
  storeId: string;
  name: string;
  slug: string;
}

/** `GET /api/brands/:brandId/analytics/summary`: each branch, and the brand's total (the sum of the branches). */
export interface AnalyticsBrandSummary {
  from: string;
  to: string;
  branches: AnalyticsBranch[];
  total: AnalyticsFigures;
}

/** One review as anyone may read it (GET /api/stores/:storeRef/reviews): published only. */
export interface PublicReview {
  id: string;
  rating: number;
  comment: string | null;
  tags: string[];
  items: { menuItemId: string; name: string; liked: boolean }[];
  createdAt: string;
  /** "Asha K.", one name alone, or "A customer" for a deleted account. */
  author: string;
}

export interface PublicReviewsPage {
  reviews: PublicReview[];
  nextCursor: string | null;
}

/** A review as its café's managers and an admin read it: every status, with the report and the decision on it. */
export interface ManagedReview extends PublicReview {
  storeId: string;
  /** The café's name now, whatever its status. */
  storeName: string;
  orderId: string;
  status: Review['status'];
  reported: { reason: string; at: string } | null;
  moderated: { reason: string; at: string } | null;
}

export interface ManagedReviewsPage {
  reviews: ManagedReview[];
  nextCursor: string | null;
}

/** The cost of one unit in effect today. TEMPLATE: the brand's default, as the branch has entered none of its own. */
export interface UnitCost {
  unitCostPaise: number;
  effectiveFrom: string;
  source: 'OWN' | 'TEMPLATE';
}

/** GET /api/stores/:storeId/costs: the live dishes and add-on groups, each with its cost today (null: none entered). */
export interface Costs {
  /** The store's IANA zone: "today" for a cost's first day (a brand template cannot read its opening hours). */
  timezone: string;
  items: {
    menuItemId: string;
    name: string;
    category: string;
    modifierGroupIds: string[];
    cost: UnitCost | null;
  }[];
  modifierGroups: {
    id: string;
    name: string;
    options: { id: string; name: string; cost: UnitCost | null }[];
  }[];
}

export interface Expense {
  id: string;
  category:
    | 'RENT'
    | 'SALARIES'
    | 'UTILITIES'
    | 'INGREDIENTS'
    | 'PACKAGING'
    | 'MAINTENANCE'
    | 'MARKETING'
    | 'OTHER';
  amountPaise: number;
  incurredOn: string;
  /** MONTHLY: the amount covers the whole calendar month of incurredOn. */
  recurrence: 'ONE_TIME' | 'MONTHLY';
  note: string | null;
  createdAt: string;
}
