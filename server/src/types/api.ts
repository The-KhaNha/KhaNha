// Response shapes shared with the client. Keep these in sync with the API contract.
import type { PolicySnapshot } from '../domain/cancellation';
import type { OpenStateName } from '../domain/schedule';
import type {
  ActorType,
  OrderStatus,
  PaymentState,
  PaymentStatus,
  RefundReason,
  RefundState,
  Role,
  StoreRole,
} from './enums';

export interface UserDto {
  id: string;
  name: string;
  email: string;
  /** The person proved the inbox (an emailed code, an email change, or Google): P15 part 03. */
  emailVerified: boolean;
  phone: string | null;
  role: Role;
  createdAt: string;
  /** The stores this account works at (P2.2); the brand's owner has no rows here. */
  memberships: {
    storeId: string;
    storeSlug: string;
    storeName: string;
    role: StoreRole;
    /** The store's setting: whether its STAFF may change stock (a manager may change it at any time). */
    staffCanEditStock: boolean;
  }[];
  /** The brands this account owns: OWNER of every store of each (ADR-001). */
  ownedBrands: { id: string; name: string; slug: string }[];
  /** The phone number was shown to be this account's (a linked WhatsApp chat from it, P7-B.3a). */
  phoneVerified: boolean;
  /** A WhatsApp chat is linked, and order updates are on for it (P7-B.3a). */
  whatsapp: { linked: boolean; updates: boolean };
}

/** GET/PATCH /api/admin/stores/whatsapp: a store's WhatsApp number as an admin sets it (P7-B.3a). */
export interface StoreWhatsAppDto {
  storeId: string;
  storeName: string;
  brandName: string;
  phoneNumberId: string | null;
  number: string | null;
  status: 'OFF' | 'PENDING' | 'LIVE';
  /** On the platform's shared KhaNha number (P16): used while the café has no LIVE number of its own. */
  shared: boolean;
}

/** GET /api/stores/:storeId/chats: a chat handed to the café's staff (P7-B.3b). Never the customer's number. */
export interface WhatsAppChatDto {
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
  lastMessage: WhatsAppChatPreviewDto | null;
}

/** The newest message of a chat, as the chat page's list shows it (P16). */
export interface WhatsAppChatPreviewDto {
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
export interface WhatsAppChatMessageDto {
  id: string;
  direction: 'IN' | 'OUT';
  body: string;
  createdAt: string;
  /** A staff reply whose send has no answer from Meta yet (running, or timed out): it may not have reached them. */
  pending: boolean;
  /** The bot's reply (OUT), kept since P16 so the café reads the whole chat. */
  fromBot: boolean;
  kind: WhatsAppMessageKind;
  /** `image` and `sticker` only; null for every other kind. READY: GET /stores/:storeId/chats/:chatId/media/:id. */
  mediaStatus: WhatsAppMediaStatus | null;
}

/** POST /api/me/whatsapp/link-code: the link that opens the café's chat with the code typed in. */
export interface WhatsAppLinkDto {
  url: string;
  expiresAt: string;
}

/** A WhatsApp chat's cart, handed to the website once (POST /api/cart-handoffs/claim, P7-B PR 26). No prices. */
export interface CartHandoffDto {
  id: string;
  store: { id: string; slug: string; name: string };
  items: { itemId: string; quantity: number }[];
}

/** POST /api/orders/:id/whatsapp-link: linked in one tap, or a link code to send from the chat instead. */
export type OrderWhatsAppLinkDto = { linked: true } | { linked: false; link: WhatsAppLinkDto };

export interface StoreDto {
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
  /** Kept for older clients: the same numbers as etaMinutes (P6.1). */
  prepTimeMinMinutes: number;
  prepTimeMaxMinutes: number;
  /** The wait now for one typical item, queue included (domain/eta.ts); `high` is what an order would be promised. */
  etaMinutes: { low: number; high: number };
  /** Minutes a READY order waits at the counter before it expires and the café is paid (P5.9). */
  pickupWindowMinutes: number;
  /** The store's active cancellation policy, under the site's maximum fee; version 0 is the default (P5 PR 04). */
  cancellationPolicy: CancellationPolicyDto;
  /** The café's WhatsApp number while it is live, digits with the country code (P7-B.3a); null otherwise. */
  /**
   * The café's WhatsApp (P7-B.3a; P16): the number it answers on, its chat link (on the shared KhaNha number, the link
   * names the café), and whether it is the shared number. Null when it answers on none.
   */
  whatsapp: { number: string; chatUrl: string; shared: boolean } | null;
  /** Whether the café takes a note with an order (P7-B.5); a pre-order also needs its window to allow one. */
  allowOrderNotes: boolean;
  /** The café's stars from published reviews (P7.5); null while it has fewer than ratingMinCount. */
  rating: StoreRatingDto | null;
  /** The store's IANA zone (`stores.timezone`): the client shows the store's moments in it (TODO 36). */
  timezone: string;
}

/**
 * A café's shown stars (P7.5): (C × m + Σ) / (C + n) to one decimal, C = ratingPriorWeight, m = ratingPriorMean,
 * over `count` published ratings (domain/ratings.ts).
 */
export interface StoreRatingDto {
  value: number;
  count: number;
}

/** One pre-order run an item can be ordered for (P7-B.5), as the menu shows it. */
export interface PreorderRunDto {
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
  /** Units of this item the run can still take; null: no limit. */
  itemLeft: number | null;
  /** false: the item is made one fixed way; options are refused. */
  allowModifiers: boolean;
  /** false: no note on the order or its lines. */
  allowNotes: boolean;
  /** Whole rupees: the item's price on this run, the choices it is made with (`fixedChoices`) included. */
  price: number;
  /** The choices the run makes the item with when options are off ("Large"); empty otherwise. */
  fixedChoices: string[];
}

/** A pre-order's pickup, as an order or a quote carries it (P7-B.5). */
export interface OrderPreorderDto {
  runId: string;
  name: string;
  pickupFrom: string;
  pickupUntil: string;
}

/** A run on the board's Pre-orders lane (GET /api/stores/:storeId/order-window-runs, P7-B.5). */
export interface StoreRunDto {
  id: string;
  windowId: string;
  name: string;
  pickupOn: string;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
  /** Its cutoff has passed: no more orders, and the batch can start. */
  closed: boolean;
  /** Its paid orders (not cancelled or rejected), and how many are at each step of the kitchen. */
  orders: { total: number; placed: number; preparing: number; ready: number };
}

/** What the kitchen cooks for a run (GET …/order-window-runs/:runId/prep-list): totals over its paid orders. */
export interface PrepListDto {
  runId: string;
  orders: number;
  items: {
    menuItemId: string;
    name: string;
    quantity: number;
    options: { group: string; name: string; quantity: number }[];
    notes: string[];
    /** The notes by trimmed text: the units asking for it, and those orders' pickup tokens. Most units first. */
    noteGroups: { note: string; quantity: number; tokens: string[] }[];
  }[];
}

/** A cancellation policy as the customer reads it: the generated sentence and the rules it came from. */
export type CancellationPolicyDto = PolicySnapshot;

/** One row of GET /api/stores: what a store picker shows. */
export interface StoreSummaryDto extends Pick<
  StoreDto,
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
export interface ManagedStoreDto {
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
  /** The store's live WhatsApp number (P7-B.3a), for its wa.me link and QR code; null unless LIVE. */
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

/** What a branch still lacks before it can be published (store_publish_missing); empty: ready. */
export type PublishMissing = 'address' | 'hours' | 'menu';

/** GET /api/stores/:storeId/manage: the store as its managers see it, whatever its status, and its go-live checklist. */
export interface ManageStoreResponseDto {
  store: ManagedStoreDto;
  brand: { id: string; name: string; slug: string };
  missing: PublishMissing[];
}

/** One brand of GET /api/brands/mine: its branches (every status) and its template, which branches copy. */
export interface MyBrandDto {
  id: string;
  name: string;
  slug: string;
  /** ARCHIVED once the owner deleted the chain: listed read-only. */
  status: StoreStatus;
  template: ManagedStoreDto | null;
  stores: ManagedStoreDto[];
}

/** One weekly interval of GET /api/stores/:storeRef/hours; `HH:MM`, `closesAt` before `opensAt` runs past midnight. */
export interface StoreHoursDto {
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  dayOfWeek: number;
  opensAt: string;
  closesAt: string;
}

export interface ScheduleExceptionDto {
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
  hours: StoreHoursDto[];
  exceptions: ScheduleExceptionDto[];
}

export interface MenuItemDto {
  id: string;
  category: string;
  name: string;
  description: string;
  price: number;
  /** null: no photo yet (an item made in the editor before its upload). */
  imageUrl: string | null;
  /** An uploaded photo's WebP sizes, for `<img srcset>` ("/media/… 400w, /media/… 900w"); null for a bundled photo. */
  imageSrcSet: string | null;
  /** The item's modifier groups, in order, as keys of MenuResponse.modifierGroups; empty while `modifiers` is off. */
  modifierGroupIds: string[];
  /** null: not marked. */
  diet: Diet | null;
  /** Effective availability: false when the item is switched off OR its tracked stock has run out. */
  isAvailable: boolean;
  isPopular: boolean;
  sortOrder: number;
  /** Units left when the item tracks stock; null = not tracked (only the per-order cap applies). */
  stockQuantity: number | null;
  /**
   * While `order_windows` is on, the runs this item can be pre-ordered for, soonest pickup first: the open ones, or
   * the next one when none is open. null: not a pre-order item (or the flag is off). An item in a pre-order with no
   * open run is `isAvailable: false`, so a client that ignores this field never offers it.
   */
  preorder: PreorderRunDto[] | null;
  /** The share of published thumbs that are up, 0–100 (P7.5); null under ratingMinCount (and outside the public menu). */
  likedPercent: number | null;
}

export type Diet = 'VEG' | 'NON_VEG' | 'EGG';

/** An item in the menu editor (`GET /api/stores/:storeId/menu-items`): archived ones too, with the raw switch. */
export interface ManagedMenuItemDto extends MenuItemDto {
  /** The switch alone; `isAvailable` also counts stock. Always false once archived. */
  isEnabled: boolean;
  archivedAt: string | null;
  /** The brand template item this one was copied from (its lineage, P3.1); null for a branch's own item or a template's. */
  templateItemId: string | null;
  /** Minutes this item adds to the store's base wait (P6.1); not in the public menu. */
  prepOffsetMinutes: number;
}

export interface MenuCategoryDto {
  name: string;
  items: MenuItemDto[];
}

export interface MenuResponse {
  /** Cart rules: most of one item per order, and the stock at or below which the menu says "only N left". */
  rules: { maxQuantityPerItem: number; lowStockThreshold: number };
  store: StoreDto;
  popular: MenuItemDto[];
  categories: MenuCategoryDto[];
  /** Every modifier group the menu's items offer, once (items name them by id); empty while `modifiers` is off. */
  modifierGroups: Record<string, ModifierGroupDto>;
  /** The store banner's slides, built and in display order (P7-B.4); absent while the `announcements` flag is off. */
  banner?: BannerSlideDto[];
}

/** GET /api/stores: the active stores, and the platform's notices (absent while the `announcements` flag is off). */
export interface StoreListResponseDto {
  stores: StoreSummaryDto[];
  banner?: BannerSlideDto[];
}

/** A posted slide's kind (announcements.kind), then the automatic ones (domain/banner.ts). */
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

/** One banner slide (P7-B.4). The client applies no rule of its own: it shows what is here, in this order. */
export interface BannerSlideDto {
  /** A posted slide's id (what a dismissal remembers); `auto:<KIND>` or `run:<id>` for an automatic one. */
  id: string;
  kind: BannerSlideKind;
  title: string;
  body: string | null;
  /** A posted slide's photo (the widest variant); null: a text slide. */
  imageUrl: string | null;
  /** The slide's action opens this item of the menu; null: none. */
  menuItemId: string | null;
  /** A PREORDER slide's run: its action starts that pre-order. */
  orderWindowRunId: string | null;
}

/** A posted slide as its editor reads it (GET …/announcements); only those not yet ended. */
export interface AnnouncementDto {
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

/** A choice on an item (P3.2): "Size" (choose 1), "Add-ons" (up to 3). */
export interface ModifierGroupDto {
  id: string;
  name: string;
  /** 0: optional. */
  minSelect: number;
  maxSelect: number;
  options: {
    id: string;
    name: string;
    /** Whole rupees, may be negative ("Small −₹20"). */
    priceDelta: number;
    /** Applied when the group is required and nothing is chosen. */
    isDefault: boolean;
    isAvailable: boolean;
  }[];
}

/**
 * Why an order ended where it did (orders.status_reason): a store's reason for rejecting or cancelling it, the
 * deadline's, or the customer's own cancel.
 */
export type StatusReason =
  'OUT_OF_STOCK' | 'TOO_BUSY' | 'CLOSING' | 'OTHER' | 'ACCEPTANCE_TIMEOUT' | 'CUSTOMER_CANCELLED';

/** A store's own limits (GET/PATCH /api/stores/:storeId/settings), edited by its manager or owner. */
export interface StoreSettingsDto {
  maxQuantityPerItem: number;
  lowStockThreshold: number;
  staffOrderListLimit: number;
  /** Minutes before closing at which the store stops taking orders; 0 = until it closes. */
  lastOrderMinutesBeforeClose: number;
  /** Whether STAFF may change stock here (P3.5); managers and the owner always may. */
  staffCanEditStock: boolean;
  /** The wait (P6.1, domain/eta.ts), minutes except etaParallelOrders. One order takes this long with nothing ahead. */
  etaBaseMinutes: number;
  /** Each unit after the first adds this. */
  etaExtraItemMinutes: number;
  /** Orders the kitchen makes at once. */
  etaParallelOrders: number;
  /** Each batch of orders ahead adds this. */
  etaQueueMinutes: number;
  /** Added to the estimate for the promise. */
  etaBufferMinutes: number;
  /** Never promise more than this (at least etaBaseMinutes). */
  etaMaxMinutes: number;
  /** Orders placed within this many minutes are lined up alike dishes together (P7-B.8); 0 = oldest first. */
  prepGroupMinutes: number;
  /** "Message the café" on WhatsApp may hand a chat to the staff inbox (P7-B.3b). */
  whatsappInboxEnabled: boolean;
  /** The banner's automatic slides this café switched off (P7-B.4). */
  bannerAutoOff: ('CLOSING_SOON' | 'OPEN_LATE' | 'PREORDER' | 'NEW' | 'TRENDING')[];
  /** Which paid orders wait for the store to accept them (P5.5, with the acceptance_flow flag): never, those holding a
   * stock-tracked item, or all. */
  acceptanceMode: 'AUTO' | 'LIMITED_ITEMS' | 'ALL';
  /** How long the store has to accept, in seconds; then the order is rejected and refunded. */
  acceptanceTimeoutSeconds: number;
  /** Minutes past the promised time after which an order counts as late. */
  slaBufferMinutes: number;
  /** Minutes a READY order waits at the counter before it expires (P5.9). */
  pickupWindowMinutes: number;
  /** Whether customers may add a note to an order and its lines (P7-B.5). */
  allowOrderNotes: boolean;
}

/** One hand-made stock change (GET /api/stores/:storeId/stock-movements). Sales are not movements. */
export interface StockMovementDto {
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

/** One person on a store's team (GET /api/stores/:storeId/members). The brand's owner is not a member. */
export interface MemberDto {
  /** The membership's id, which DELETE /api/stores/:storeId/members/:membershipId takes. */
  id: string;
  userId: string;
  name: string;
  email: string;
  role: StoreRole;
  joinedAt: string;
}

/** An open invite: not accepted, not revoked. One past `expiresAt` can no longer be accepted. */
export interface InviteDto {
  id: string;
  email: string;
  role: StoreRole;
  expiresAt: string;
  createdAt: string;
}

/** An open owner invite (P7.4a); its token is returned once, when it is made, and never again. */
export interface BrandInviteDto {
  id: string;
  email: string;
  expiresAt: string;
  createdAt: string;
}

/** One brand on the admin's Restaurants list: its owner, or the invite waiting for one. */
export interface AdminBrandDto {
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
  invite: BrandInviteDto | null;
}

/** One store on the admin's Stores list (P7.4): its brand, status, the reason an admin gave, and its go-live checklist. */
export interface AdminStoreDto {
  id: string;
  name: string;
  slug: string;
  brand: { id: string; name: string };
  status: StoreStatus;
  /** The reason given with the last suspend, restore or archive; null until an admin moved it. */
  statusReason: string | null;
  statusChangedAt: string | null;
  /** What it still lacks before it could be published (store_publish_missing); empty: ready. */
  missing: PublishMissing[];
}

/** GET /api/admin/stores: one page, by name; `nextCursor` asks for the next (null: the last page). */
export interface AdminStorePageDto {
  stores: AdminStoreDto[];
  nextCursor: number | null;
}

/**
 * An order on an admin's support view of a store (D8): the board's order without `hasPhone`, so the view says nothing
 * about the customer's number. Its type is built from OrderDto, and serializers.safe.test.ts checks its keys.
 */
export type AdminViewOrderDto = Omit<OrderDto, 'hasPhone'>;

/** GET /api/admin/stores/:storeId/view: the store, its menu and its board, read-only; each open is audited. */
export interface AdminStoreViewDto {
  store: ManagedStoreDto;
  brand: { id: string; name: string; slug: string };
  /** The menu's items, archived ones left out. */
  menu: ManagedMenuItemDto[];
  /** The board as its staff see it: open orders, then the store's latest finished ones. */
  board: AdminViewOrderDto[];
}

/** GET /api/admin/staging/team (staging only): who can be put on a team, and where. */
export interface StagingTeamDto {
  people: { id: string; name: string; email: string; role: Role }[];
  /** Every store but brand templates, with its brand's name. */
  stores: { id: string; name: string; brandName: string }[];
}

/** Site-wide limits edited on the admin dashboard (the site_settings row). */
export interface SiteSettingsDto {
  customerOrderHistoryLimit: number;
  /** Most lines one order may have (enforced by createCheckout). */
  maxLinesPerOrder: number;
  /** Client poll intervals in ms: one order's page, the customer's order list, the staff board. */
  orderPollMs: number;
  ordersPollMs: number;
  staffBoardPollMs: number;
  /** The share of page loads (0–100) whose errors the client reports to POST /api/client-errors. */
  clientErrorSamplePercent: number;
  /** The highest fee (0–100%) a cancellation policy may keep; every refund is capped at it. */
  maxCancellationFeePercent: number;
  /** How long after paying a customer may still cancel for free at a store on the Standard policy (1–60 minutes). */
  standardCancelMinutes: number;
  /** How long a checkout keeps its stock while the customer pays, in seconds (120–1800). */
  holdTtlSeconds: number;
  /** The platform's share of an order, in basis points (0–5000), unless the operator sets the store's own. */
  defaultCommissionBps: number;
  /** How long after collection a customer may report an order to its store, in hours (1–168). */
  complaintWindowHours: number;
  /** Upheld complaints in 30 days (0–20) above which a customer's next ones go to an admin. */
  complaintReviewLimit: number;
  /** How many days after collection a customer may rate an order (1–30). */
  reviewWindowDays: number;
  /** Published ratings a café or a dish needs before its score is shown (1–100). */
  ratingMinCount: number;
  /** A café's stars lean towards this value (1–5) as if it had ratingPriorWeight (0–1000) more ratings of it. */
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
  /** The banner (P7-B.4): posted slides not yet ended per store (1–10), and slides on one banner (1–8). */
  maxActiveAnnouncements: number;
  maxBannerSlides: number;
  /** How long an item is "New on the menu", in days (1–30). */
  newItemDays: number;
  /** Trending: orders of the last this many minutes (30–720), in at least this many of them (2–100). */
  trendingWindowMinutes: number;
  trendingMinOrders: number;
  /** Orders an item needs to be one of a customer's usuals (1–10), and the days over which an old order fades (7–180). */
  usualsMinOrders: number;
  usualsHalfLifeDays: number;
  /** The oldest client version served; older clients get 426 CLIENT_OUTDATED. */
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

export interface OrderItemDto {
  id: string;
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  /** The menu item's photo when the order was placed, so order screens need no menu lookup for thumbnails. */
  imageUrl: string | null;
  /** The item's own price, whole rupees, before its options (`unitPrice` includes them); null on older orders. */
  baseUnitPrice: number | null;
  /**
   * The options the line was made with, as they were then (P3.2): empty for a line without any. `optionId` is the
   * option still on the menu (a reorder re-adds it), null once the option was deleted.
   */
  modifiers: {
    optionId: string | null;
    groupName: string;
    optionName: string;
    priceDelta: number;
  }[];
  /** The customer's note on this line (P7-B.5); null for none. */
  note: string | null;
}

export interface RefundDto {
  amountPaise: number;
  state: RefundState;
  reason: RefundReason;
  reference: string | null;
  requestedAt: string;
  processedAt: string | null;
}

/**
 * Where a PLACED order stands in the kitchen's line (P7-B.8): its place, from 0, and the neighbours it is cooked with.
 * `quantity` counts the batch's units of that dish (ITEM) or category (CATEGORY).
 */
export interface OrderPrepDto {
  position: number;
  batch: { kind: 'ITEM' | 'CATEGORY'; label: string; quantity: number } | null;
}

export interface OrderDto {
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
  /**
   * The store's name when the order was placed; its slug is the live one, for a link to the store; its zone, for the
   * order's pickup and cancel times (TODO 36).
   */
  store: { id: string; name: string; slug: string; timezone: string };
  items: OrderItemDto[];
  /** While the order waits for payment, when its hold ends and its stock goes back; null otherwise. */
  holdExpiresAt: string | null;
  /** While the order waits for the store to accept it (P5.5), until when; then it is rejected and refunded. */
  acceptanceDeadline: string | null;
  /**
   * Why the order ended where it did: on a REJECTED order OUT_OF_STOCK, TOO_BUSY, CLOSING, OTHER or ACCEPTANCE_TIMEOUT;
   * null when none was recorded (a late payment's rejection, an older order).
   */
  statusReason: StatusReason | null;
  /**
   * The time the café promised when the order was paid (P5.9; estimatedReadyAt carries the same); null for an order paid
   * before promises were kept.
   */
  promisedReadyAt: string | null;
  /** When the café was found late with it (past the promise and its grace): the customer may cancel for a full refund. */
  slaBreachedAt: string | null;
  /** When staff marked it ready; null before, and for an order made ready before this was recorded. */
  readyAt: string | null;
  /** Until when a READY order waits at the counter; then it expires and the café is paid. Null before READY. */
  pickupDeadline: string | null;
  /** A pre-order's run and pickup window (P7-B.5): shown instead of the ETA. null for an ordinary order. */
  preorder: OrderPreorderDto | null;
  /** The order's online payment (P5.3); null for an order with none (paid before P5, or not yet attached). */
  payment: { state: PaymentState; provider: string } | null;
  /**
   * The order's refunds, oldest first (P5.7): empty for an order never refunded. `reference` is the provider's, for
   * the customer's bank, once the refund is processed. Amounts in paise (new money fields are, ADR-004).
   */
  refunds: RefundDto[];
  /**
   * The order's pickup (P6.2), from the moment it is placed; null for an order not placed yet or placed before tokens.
   * `token` (482) is public: called out and shown on the counter screen. `code` and `qrPayload` prove the order
   * is yours: only its owner gets them, only while it is READY or EXPIRED, and only where codes are on.
   */
  pickup: { token: string; code: string | null; qrPayload: string | null } | null;
  /** Only in a store's board list: the order's place in the kitchen (P7-B.8); null once it is not PLACED. */
  prep?: OrderPrepDto | null;
  /** Only for the order's owner (P7.5): their review, or until when they may write one; null when they may not. */
  review?: OrderReviewDto | null;
}

/**
 * The owner's review of an order: its fields and `editableUntil` as on ReviewDto; or, with `id: null`, none yet and they
 * may write one until `until` (collection + reviewWindowDays, while reviews are on).
 */
export type OrderReviewDto =
  | Pick<ReviewDto, 'id' | 'rating' | 'comment' | 'tags' | 'items' | 'editableUntil'>
  | { id: null; until: string };

/**
 * One moment in an order's life (P6.4), from its domain events, oldest first. `by` is a store member's first name,
 * `customer` or `system` for the store; for the order's owner it is `you`, `store` or `system`, never a member's name.
 * Events are kept 30 days, so an older order has an empty timeline.
 */
export interface OrderTimelineEntryDto {
  /** awaiting_acceptance: paid, waiting for the store; accepted / rejected: its answer (P5.5). */
  type:
    | 'awaiting_acceptance'
    | 'accepted'
    | 'rejected'
    | 'placed'
    | 'preparing'
    | 'ready'
    | 'collected'
    | 'cancelled';
  at: string;
  by: string;
}

/** The owner may cancel now: until `until`, or, when it is null, for as long as the order is in this status. */
export interface OrderCancelDto {
  until: string | null;
  /** The share of the total that comes back if they cancel now (P5.8), and the amount in paise. */
  refundPercent: number;
  refundPaise: number;
}

/** GET /api/orders/:id and GET /api/stores/:storeId/orders/:orderId: one order, with its timeline. */
export interface OrderDetailDto extends OrderDto {
  timeline: OrderTimelineEntryDto[];
  /** Set while the owner may cancel the order themselves, as of this answer; always null for the store. */
  cancel: OrderCancelDto | null;
}

/** POST /api/stores/:storeId/orders/:orderId/reveal-phone (P6.4): null when the customer left no number. */
export interface RevealPhoneDto {
  phone: string | null;
}

/** GET /api/stores/:storeId/features (P6.4): the client-visible flags, evaluated for this store and caller. */
export interface StoreFeaturesDto {
  features: Record<string, boolean>;
}

/** GET /api/stores/:storeRef/display (P6.2): the counter screen. Tokens only: no names, no order ids. */
export interface StoreDisplayDto {
  storeName: string;
  /** The tokens of the store's READY orders, the longest-waiting first. */
  ready: string[];
}

/** POST /api/checkout/quote (P6.1): what placing this cart now would cost and promise; nothing is held or written. */
export interface CheckoutQuoteDto {
  /** Whole rupees, priced from the database as placing the order would. */
  total: number;
  /** The wait for this cart and the queue now; `high` is the time the order would be promised. */
  etaMinutes: { low: number; high: number };
  /** The policy the customer would agree to (its version is what POST /api/checkout sends back). */
  cancellationPolicy: CancellationPolicyDto;
  /** For a pre-order cart, the run it would be placed for: its pickup window replaces the ETA. null otherwise. */
  preorder: OrderPreorderDto | null; /** Payments off at this store (flag `pay_at_counter`, never on production): the order is placed unpaid and paid at
   * the counter, so the checkout has no payment step. Absent from a server before it. */
  payAtCounter?: boolean;
}

/**
 * Where the customer pays: a page to send the browser to, or (Cashfree and Razorpay, P4 step 5) a session the
 * provider's browser script opens, loaded by the checkout page only then.
 */
export type CheckoutSessionDto =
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
export interface CheckoutDto {
  order: OrderDto;
  /** null when the order no longer waits for payment (a replay of a checkout already paid). */
  payment: {
    provider: string;
    session: CheckoutSessionDto;
    /** When the hold ends: the customer must pay before then. */
    expiresAt: string;
  } | null;
}

/** GET /api/config: what the client needs to run. The client's defaults are client/src/config/fallbacks.json. */
export interface ConfigDto {
  serverVersion: string;
  minClientVersion: string;
  /** Feature flags by name; empty until P1.7. */
  features: Record<string, boolean>;
  /** The provider a new checkout uses (`fake` outside production); null where checkout is off (no provider). */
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
export interface FavouriteStoresDto {
  storeIds: string[];
  suggestedStoreIds: string[];
}

/** A customer's complaint (P7-B.7), as they see it themselves. */
export interface ComplaintDto {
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
export interface HandledComplaintDto extends ComplaintDto {
  customerName: string;
  /** Why it is an admin's; null while it is the store's. */
  escalationReason: 'GRIEVANCE_OFFICER' | 'REVIEW_LIMIT' | 'REFUND_ASKED' | 'STORE_TIMEOUT' | null;
  /** What the store told the admin when it asked for a refund. */
  storeNote: string | null;
}

/** One of the caller's notifications (GET /api/me/notifications, P6.3). */
export interface NotificationDto {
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

export interface NotificationsPageDto {
  notifications: NotificationDto[];
  /** Pass as `cursor` for the next page; null on the last. */
  nextCursor: string | null;
}

/** POST /api/me/push-subscriptions: the id to DELETE when push is turned off on this device. */
export interface PushSubscriptionDto {
  id: string;
}

/** One audit_log row (GET /api/stores/:storeId/audit; the admin read adds the actor's name): who changed what, when. */
export interface AuditEntryDto {
  id: number;
  occurredAt: string;
  actorType: ActorType;
  /** The profile id for a USER, null for system actors. */
  actorId: string | null;
  /** The actor's role when the change happened. */
  actorRole: string | null;
  storeId: string | null;
  /** 'order.status_changed', 'menu_item.changed', ... */
  action: string;
  entityType: string;
  entityId: string;
  /** The watched columns that changed, as { column: [old, new] }. */
  changes: Record<string, [unknown, unknown]> | null;
  reason: string | null;
  requestId: string | null;
}

/** GET /api/stores/:storeId/audit: one page, newest first. Pass nextCursor back as `before`; null on the last page. */
export interface AuditPageDto {
  entries: AuditEntryDto[];
  nextCursor: number | null;
}

/**
 * One row of the admin's audit read, with the actor's name. Admin only: the store read shares the row shape but names
 * no one, so a manager learns no admin's or customer's name from it.
 */
export interface AdminAuditEntryDto extends AuditEntryDto {
  /** The actor's profile name ('Deleted customer' for an erased account); null for a system actor or a missing profile row. */
  actorName: string | null;
}

/** GET /api/admin/audit: one page, newest first, paged like AuditPageDto. */
export interface AdminAuditPageDto {
  entries: AdminAuditEntryDto[];
  nextCursor: number | null;
}

/**
 * A reconciliation exception (GET /api/admin/recon/exceptions, P5.10): something about money that did not agree, for a
 * person. `kind` is a settlement mismatch (MISSING_OURS, MISSING_THEIRS, AMOUNT_MISMATCH, STATE_MISMATCH), a ledger
 * violation (UNBALANCED_TRANSACTION, NEGATIVE_BALANCE, ORDER_FUNDS_MISMATCH) or PAID_ORDER_NOT_REFUNDED.
 */
export interface ReconExceptionDto {
  id: string;
  kind: string;
  provider: string | null;
  orderId: string | null;
  /** Ids, amounts in paise and states: what the runbook (docs/PAYMENTS.md) needs to find it. */
  detail: Record<string, unknown>;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
}

/** A refund as an admin sees it (GET /api/admin/refunds, POST /api/admin/refunds/:id/retry). */
export interface AdminRefundDto {
  id: string;
  orderId: string;
  paymentId: string;
  amountPaise: number;
  reason: RefundReason;
  state: RefundState;
  attempts: number;
  /** What the last failed attempt said: the provider's error, never a payload. */
  lastError: string | null;
  gatewayRefundId: string | null;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
}

/** One feature_flags row (GET /api/admin/flags, PATCH /api/admin/flags/:key). */
export interface FeatureFlagDto {
  key: string;
  description: string;
  enabled: boolean;
  /** Served to the client through GET /api/config (P1.7, PR 14). */
  clientVisible: boolean;
  /** Who gets it once enabled: each list narrows, `percent` is a stable share of signed-in users. Null when the
   * stored rules do not parse (a hand edit): the flag is then off for everyone, whatever `enabled` says. */
  rules: { storeIds?: string[]; roles?: Role[]; percent?: number } | null;
  /** The rule kinds this flag can honour; PATCH refuses any other. */
  supportedRules: ('storeIds' | 'roles' | 'percent')[];
  updatedAt: string;
  /** The admin who last changed it; null for a migration or a deleted account. */
  updatedBy: string | null;
  /** Their name, for the switches screen; null when `updatedBy` is. */
  updatedByName: string | null;
}

/** One photo upload (P3.3): its progress and, once the pipeline has run, its variants. */
export interface MediaUploadDto {
  id: string;
  status: 'PENDING' | 'UPLOADED' | 'PROCESSED' | 'FAILED';
  contentType: string;
  byteSize: number;
  /** Where the photo is served from: the largest variant once PROCESSED, the original before. */
  url: string;
  /** The WebP copies, narrowest first, once PROCESSED; null before. */
  variants: { width: number; height: number; url: string }[] | null;
  failure: string | null;
  createdAt: string;
}

/** One dated occurrence of a pre-order (P7-B.5); instants are ISO, the day is the store's. */
export interface OrderWindowRunDto {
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
  local: OrderWindowRunLocalDto;
}

/** A run's opening, cutoff and pickup in the store's clock, in the pre-order's own terms (days before its pickup day). */
export interface OrderWindowRunLocalDto {
  opensDaysBefore: number;
  opensAt: string;
  cutoffDaysBefore: number;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
}

export interface OrderWindowItemDto {
  menuItemId: string;
  /** The most portions per run; null for no limit. */
  maxQty: number | null;
  /** The choice the batch is cooked with when customers may not pick options. */
  fixedOptionIds: string[];
}

/** A store's pre-order as Manage edits it: store-local days and times (HH:MM), its items and its next runs. */
export interface OrderWindowDto {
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
  items: OrderWindowItemDto[];
  runs: OrderWindowRunDto[];
}

/** One of the caller's usual items at a store (GET /api/me/stores/:storeId/usuals), best first. */
export interface UsualDto {
  menuItemId: string;
  /** Collected orders of theirs that held it, in the last 90 days. */
  orderCount: number;
}

/** The caller's review of one order (POST /api/orders/:id/review). */
export interface ReviewDto {
  id: string;
  orderId: string;
  /** Stars for the café, 1–5. */
  rating: number;
  comment: string | null;
  /** From LIMITS.review.tags. */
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

/**
 * What a store did over a day, a month or a whole range (P7.1; docs/ANALYTICS.md). Money in paise. A month, a range
 * and a brand's sum carry null for the averages, the 90th percentile and the different customers: days cannot be added
 * up for those.
 */
export interface AnalyticsFiguresDto {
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
export interface AnalyticsSummaryRowDto extends AnalyticsFiguresDto {
  period: string;
}

/** `GET /api/stores/:storeId/analytics/summary`: every day (or month) of the range, a day without orders as zeros. */
export interface AnalyticsSummaryDto {
  from: string;
  to: string;
  granularity: 'day' | 'month';
  rows: AnalyticsSummaryRowDto[];
  totals: AnalyticsFiguresDto;
}

/** One dish over a range (`GET …/analytics/items`), named as it is now. */
export interface AnalyticsItemDto {
  menuItemId: string;
  name: string;
  qtySold: number;
  grossSalesPaise: number;
  /** Portions on orders refunded in full. */
  qtyRefunded: number;
}

/** One clock hour (0–23, the café's time) over a range (`GET …/analytics/hours`). */
export interface AnalyticsHourDto {
  hour: number;
  orders: number;
  /** Null when no order of that hour has a preparation time. */
  avgPrepMinutes: number | null;
}

/** One business day of the store's payable (`GET …/analytics/payouts`). */
export interface AnalyticsPayoutDayDto {
  date: string;
  /** Held for the store: its share of settled orders and kept cancellation fees. */
  creditedPaise: number;
  /** Paid out to the store or reversed. */
  debitedPaise: number;
}

/** `GET …/analytics/payouts`: every day of the range, and what the store is owed now. */
export interface AnalyticsPayoutsDto {
  from: string;
  to: string;
  balancePaise: number;
  days: AnalyticsPayoutDayDto[];
}

/** One branch's sum over the range in a brand's summary. */
export interface AnalyticsBranchDto extends AnalyticsFiguresDto {
  storeId: string;
  name: string;
  slug: string;
}

/** `GET /api/brands/:brandId/analytics/summary`: each branch, and the brand's total (the sum of the branches). */
export interface AnalyticsBrandSummaryDto {
  from: string;
  to: string;
  branches: AnalyticsBranchDto[];
  total: AnalyticsFiguresDto;
}

/** One review as anyone may read it (GET /api/stores/:storeRef/reviews): published only, never who wrote it in full. */
export interface PublicReviewDto {
  id: string;
  rating: number;
  comment: string | null;
  tags: string[];
  /** The order lines it rated, with the dish's name as ordered. */
  items: { menuItemId: string; name: string; liked: boolean }[];
  createdAt: string;
  /** The writer's first name and last initial ("Asha K."), one name alone, or "A customer" for a deleted account. */
  author: string;
}

/** GET /api/stores/:storeRef/reviews: newest first. Pass nextCursor back as `cursor`; null on the last page. */
export interface PublicReviewsPageDto {
  reviews: PublicReviewDto[];
  nextCursor: string | null;
}

/** A review as its café's managers and an admin read it: every status, with the report and the decision on it. */
export interface ManagedReviewDto extends PublicReviewDto {
  storeId: string;
  /** The café's name now, whatever its status (an admin's queue spans every café). */
  storeName: string;
  orderId: string;
  status: ReviewDto['status'];
  reported: { reason: string; at: string } | null;
  moderated: { reason: string; at: string } | null;
}

/** GET /api/stores/:storeId/reviews/manage and GET /api/admin/reviews: newest first, cursor as for the public list. */
export interface ManagedReviewsPageDto {
  reviews: ManagedReviewDto[];
  nextCursor: string | null;
}

/** The cost of one unit in effect today. TEMPLATE: the brand's default, as the branch has entered none of its own. */
export interface UnitCostDto {
  unitCostPaise: number;
  effectiveFrom: string;
  source: 'OWN' | 'TEMPLATE';
}

/** GET /api/stores/:storeId/costs: the live dishes and add-on groups, each with its cost today (null: none entered). */
export interface CostsDto {
  /** The store's IANA zone: "today" for a cost's first day (a brand template cannot read its opening hours). */
  timezone: string;
  items: {
    menuItemId: string;
    name: string;
    category: string;
    modifierGroupIds: string[];
    cost: UnitCostDto | null;
  }[];
  modifierGroups: {
    id: string;
    name: string;
    options: { id: string; name: string; cost: UnitCostDto | null }[];
  }[];
}

export interface ExpenseDto {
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
