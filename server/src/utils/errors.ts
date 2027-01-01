export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'BAD_REQUEST'
  | 'PAYLOAD_TOO_LARGE'
  | 'ITEM_NOT_FOUND'
  | 'ITEM_UNAVAILABLE'
  | 'INSUFFICIENT_STOCK'
  | 'STORE_CLOSED'
  | 'STORE_PAUSED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'EMAIL_TAKEN'
  | 'INVALID_STATUS_TRANSITION'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'MEMBERSHIP_EXISTS'
  | 'PRICE_CHANGED'
  | 'MODIFIER_REQUIRED'
  | 'MODIFIER_INVALID'
  | 'MODIFIER_CHOICE_REQUIRED'
  | 'MODIFIERS_NOT_ALLOWED'
  | 'ORDER_WINDOW_CLOSED'
  | 'ORDER_WINDOW_MIXED'
  | 'ORDER_WINDOW_FULL'
  | 'SLUG_TAKEN'
  | 'BRAND_HAS_OWNER'
  | 'MFA_REQUIRED'
  | 'MENU_FULL'
  | 'ANNOUNCEMENT_LIMIT_REACHED'
  | 'FAVOURITES_LIMIT_REACHED'
  | 'STORE_NOT_READY'
  | 'UPLOAD_INVALID'
  | 'CLIENT_OUTDATED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'PAYMENTS_NOT_ENABLED'
  | 'PAYMENT_UNAVAILABLE'
  | 'POLICY_CHANGED'
  | 'CHECKOUT_EXPIRED'
  | 'PAYMENT_NOT_COMPLETED'
  | 'NOT_CANCELLABLE'
  | 'CANCEL_TERMS_CHANGED'
  | 'COMPLAINT_WINDOW_CLOSED'
  | 'COMPLAINT_EXISTS'
  | 'REVIEW_NOT_ALLOWED'
  | 'REVIEW_EXISTS'
  | 'PICKUP_CODE_INVALID'
  | 'PICKUP_LOCKED'
  | 'PICKUP_CODES_OFF'
  | 'WHATSAPP_NOT_AVAILABLE'
  | 'WHATSAPP_NUMBER_TAKEN'
  | 'CHAT_WINDOW_CLOSED'
  | 'CHAT_NOT_IN_INBOX'
  | 'CHAT_HANDED_OVER_AGAIN'
  | 'REPLY_UNCONFIRMED'
  | 'EMAIL_PROOF_INVALID'
  | 'VERIFICATION_REQUIRED'
  | 'PHONE_TAKEN'
  | 'CODE_INVALID'
  | 'ACCOUNT_IN_USE'
  | 'ORDERS_OPEN'
  | 'INTERNAL';

/**
 * Which cart line an item error is about, so the client can point at it instead of saying "some item".
 * `available` is how many can still be ordered: 0 for a sold-out, unavailable or missing item.
 */
export interface ItemErrorDetails {
  menuItemId: string;
  name?: string;
  available: number;
}

/** Which request field an error is about, so a form can show the message on that field instead of a banner. */
export interface FieldErrorDetails {
  field: string;
}

/** Which entries of a list body were refused (POST …/menu-items/import): each one's index and why. */
export interface RowsErrorDetails {
  kind: 'rows';
  field: string;
  rows: { index: number; message: string }[];
}

/** Which order an idempotency key already placed, so the client can send the customer to it. */
export interface ReplayedOrderDetails {
  orderId: string;
  orderNumber: number;
}

/** How long until the window that refused the request resets: the Retry-After header's number, in the body. */
export interface RateLimitDetails {
  kind: 'rateLimit';
  retryAfterSeconds: number;
}

/** When a closed store opens next (ISO 8601), for a client that shows a countdown. */
export interface StoreClosedDetails {
  kind: 'storeClosed';
  nextChangeAt: string;
}

/**
 * Every shape `error.details` can take. The first three predate `kind` and stay untagged, because the deployed client
 * reads them by `code`; every new shape carries a `kind` (docs/API.md "Error details").
 */
/** When a paused store takes orders again (ISO 8601), or null when it is paused until someone resumes it. */
export interface StorePausedDetails {
  kind: 'storePaused';
  pausedUntil: string | null;
}

/** What a store still needs before it can be published (P3.1): `address`, `hours`, `menu`. */
export interface StoreNotReadyDetails {
  kind: 'storeNotReady';
  missing: string[];
}

/** Why a photo upload was refused (P3.3), so the client can say which rule it broke. */
export interface UploadInvalidDetails {
  kind: 'uploadInvalid';
  reason: 'type' | 'sizeMismatch' | 'content' | 'notUploaded' | 'state';
}

/** A menu at its cap (MENU_FULL): the most live items a store may have. */
export interface MenuFullDetails {
  kind: 'menuFull';
  max: number;
}

/** My restaurants at its cap (FAVOURITES_LIMIT_REACHED, P12.3): the most stores one account may keep. */
export interface FavouritesLimitDetails {
  kind: 'favouritesLimit';
  max: number;
}

/** Which cart line's options were refused (P3.2), and the group when the refusal is about one. */
export interface ModifierErrorDetails {
  kind: 'modifier';
  menuItemId: string;
  name: string;
  group: string | null;
}

/** The cancellation policy in force now (POLICY_CHANGED), for the customer to agree to before trying again. */
export interface PolicyChangedDetails {
  kind: 'policyChanged';
  version: number;
  summary: string;
}

/** What a VERIFICATION_REQUIRED order still needs proved (P15 parts 06 and 08). */
export interface VerificationDetails {
  kind: 'verification';
  email: boolean;
  phone: boolean;
}

/** A pre-order refusal (P7-B.5): the run, and the item when it is about one. */
export interface PreorderErrorDetails {
  kind: 'preorder';
  runId: string | null;
  menuItemId: string | null;
  name: string | null;
  available: number | null;
}

/** An archive refused while the store still has open orders or unfinished refunds (ORDERS_OPEN): how many. */
export interface OrdersOpenDetails {
  kind: 'ordersOpen';
  count: number;
}

export type ErrorDetails =
  | OrdersOpenDetails
  | PreorderErrorDetails
  | VerificationDetails
  | PolicyChangedDetails
  | ModifierErrorDetails
  | ItemErrorDetails
  | ReplayedOrderDetails
  | FieldErrorDetails
  | RowsErrorDetails
  | RateLimitDetails
  | StoreClosedDetails
  | StorePausedDetails
  | StoreNotReadyDetails
  | UploadInvalidDetails
  | MenuFullDetails
  | FavouritesLimitDetails;

/**
 * A dependency (Supabase's database or Auth, later the payment provider) failed or could not be reached. The error
 * handler answers 503 UPSTREAM_UNAVAILABLE with Retry-After, and logs it once at error with the whole cause chain.
 */
export class IntegrationError extends Error {
  /** An outage already logged at `error` for an earlier request: the error handler writes this repeat at `debug`. */
  readonly repeat: boolean;
  /** No answer came (a network error, a timeout, a body cut off): the provider may have done it anyway. */
  readonly unknownOutcome: boolean;

  constructor(
    public readonly provider: string,
    public readonly operation: string,
    public readonly retryable: boolean,
    options: { cause: unknown; repeat?: boolean; unknownOutcome?: boolean },
  ) {
    super(`${provider} ${operation} failed`, { cause: options.cause });
    this.name = 'IntegrationError';
    this.repeat = options.repeat ?? false;
    this.unknownOutcome = options.unknownOutcome ?? false;
  }
}

/** A job failed in a way a later attempt may not (a timeout, a provider's 5xx): the runner retries it with backoff. */
export class RetryableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RetryableError';
  }
}

/** A job that can never succeed (bad input, a rule that forbids it): the runner dead-letters it at once. */
export class PermanentError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PermanentError';
  }
}

/**
 * A programmer error: a state the code assumes cannot happen. Logged at error with `invariant: true` so it stands
 * apart from a failing dependency: a dead letter in a job, 500 INTERNAL in a request (like any unknown error).
 */
export class InvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvariantError';
  }
}

/** An expected failure that maps straight to an HTTP status and a user-friendly message. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: ErrorDetails,
    /** Extra fields for the error handler's log line only; never sent to the client. */
    public readonly logFields?: Record<string, string>,
    /** Logs at debug instead of the status's usual level: a repeat nobody needs to read twice. */
    public readonly logLevel?: 'debug',
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** No payment provider is configured (PAYMENT_PROVIDER=none, production until a merchant account is live). */
export const paymentsNotEnabled = (): AppError =>
  new AppError(
    409,
    'PAYMENTS_NOT_ENABLED',
    'Online payments are not available yet. Please try again later.',
  );

/**
 * The payment provider could not start a payment. The checkout was let go (its stock is back, its idempotency key
 * free), so a retry with the same key starts afresh. `cause` is the provider's error, logged with the 503.
 */
export const paymentUnavailable = (
  cause: unknown,
  logFields: { orderId: string; provider: string },
): AppError =>
  Object.assign(
    new AppError(
      503,
      'PAYMENT_UNAVAILABLE',
      'We could not start the payment. Nothing was charged. Please try again.',
      undefined,
      logFields,
    ),
    { cause },
  );

/** The store changed its cancellation policy since the customer saw it: they agree to the new one first. */
export const policyChanged = (policy: { version: number; summary: string }): AppError =>
  new AppError(
    409,
    'POLICY_CHANGED',
    `The café changed its cancellation policy: ${policy.summary} Please check it and pay again.`,
    { kind: 'policyChanged', version: policy.version, summary: policy.summary },
  );

/** The customer may not cancel (any more): the free minutes are over, or the café has started the order. */
/** The customer confirmed a refund this cancel would no longer give: they see the new amount and decide again. */
export const cancelTermsChanged = (): AppError =>
  new AppError(
    409,
    'CANCEL_TERMS_CHANGED',
    'The refund for cancelling this order has changed. Check the new amount and try again.',
  );

export const notCancellable = (): AppError =>
  new AppError(
    409,
    'NOT_CANCELLABLE',
    'This order can no longer be cancelled here. Please ask at the counter.',
  );

/** The café takes complaints about a collected order for complaint_window_hours; after that the officer does. */
export const complaintWindowClosed = (): AppError =>
  new AppError(
    409,
    'COMPLAINT_WINDOW_CLOSED',
    'This order can no longer be reported to the café here. Please write to the grievance officer.',
  );

/** The order was already reported to the café, or already has an open complaint with the grievance officer. */
export const complaintExists = (): AppError =>
  new AppError(409, 'COMPLAINT_EXISTS', 'You have already reported a problem with this order.');

/** Not a collected order of theirs inside review_window_days, or reviews are off for its café. */
export const reviewNotAllowed = (): AppError =>
  new AppError(409, 'REVIEW_NOT_ALLOWED', 'This order can no longer be rated.');

/** The order's review was written more than LIMITS.review.editHours ago, so it can no longer be changed. */
export const reviewExists = (): AppError =>
  new AppError(409, 'REVIEW_EXISTS', 'You have already rated this order.');

/** The customer already has the most unanswered complaints the grievance officer takes from one person. */
export const tooManyComplaints = (max: number): AppError =>
  new AppError(
    409,
    'COMPLAINT_EXISTS',
    `You already have ${max} complaints waiting for an answer. Please wait for one of them first.`,
  );

/** Someone else answered it first, or it is no longer (or not yet) the caller's to answer. */
export const complaintAnswered = (): AppError =>
  new AppError(
    409,
    'INVALID_STATUS_TRANSITION',
    'This complaint has already been answered or handed over. Refresh to see it.',
  );

/** An admin's retry of a refund the provider has already paid (POST /api/admin/refunds/:id/retry). */
export const refundProcessed = (): AppError =>
  new AppError(409, 'INVALID_STATUS_TRANSITION', 'This refund was processed already.');

/** The checkout is no longer waiting for payment (its hold ran out, or it was let go): start a new one. */
export const checkoutExpired = (orderId: string, orderNumber: number): AppError =>
  new AppError(
    409,
    'CHECKOUT_EXPIRED',
    'This checkout has expired. Nothing was charged. Please check out again.',
    { orderId, orderNumber },
  );

/**
 * The customer came back from the payment page, but the provider has not been paid yet (still pending). The order keeps
 * waiting while its hold lasts: asking again, or the provider's webhook, confirms it once the money lands.
 */
export const paymentNotCompleted = (orderId: string, orderNumber: number): AppError =>
  new AppError(
    409,
    'PAYMENT_NOT_COMPLETED',
    'Your payment has not gone through yet. If money left your account, we will confirm the order shortly.',
    { orderId, orderNumber },
  );

/**
 * A pickup code that matches nothing collectable at this store (P6.2). One answer whether the code is wrong, the
 * order is another store's or it was already collected, so a guess learns nothing but "no".
 */
export const pickupCodeInvalid = (): AppError =>
  new AppError(400, 'PICKUP_CODE_INVALID', 'That code does not match an order ready here.');

/** Five wrong codes for one order: only a hand-over checked by name and token (MANUAL) collects it now. */
export const pickupLocked = (): AppError =>
  new AppError(
    423,
    'PICKUP_LOCKED',
    'Too many wrong codes for this order. Check the name and token to hand it over.',
  );

/** No PICKUP_CODE_SECRET in this environment: there are no codes to check, so staff hand over by name and token. */
export const pickupCodesOff = (): AppError =>
  new AppError(
    409,
    'PICKUP_CODES_OFF',
    'Pickup codes are not set up here. Check the name and token to hand it over.',
  );

/** Why delete_own_account refused: each is something that still needs the account. */
export type AccountInUseReason =
  'ADMIN' | 'BRAND_OWNER' | 'LIVE_ORDER' | 'MONEY_PENDING' | 'OPEN_COMPLAINT';

const ACCOUNT_IN_USE_MESSAGES: Record<AccountInUseReason, string> = {
  ADMIN:
    'An admin account cannot be deleted here. Ask another admin to remove your admin role first.',
  BRAND_OWNER:
    'You own a restaurant here. Ask an admin to hand it to someone else before deleting your account.',
  LIVE_ORDER:
    'You have an order in progress. You can delete your account once it is collected or cancelled.',
  MONEY_PENDING:
    'A payment or refund for one of your orders is still going through. Try again once it has finished.',
  OPEN_COMPLAINT:
    'You have an open complaint. You can delete your account once it has been resolved.',
};

/** DELETE /api/me refused (ROADMAP P9.4): the account is still needed; the message says by what. */
export const accountInUse = (reason: AccountInUseReason): AppError =>
  new AppError(409, 'ACCOUNT_IN_USE', ACCOUNT_IN_USE_MESSAGES[reason]);

/**
 * Deleting a branch (or an admin archiving a store) refused while `count` of its orders are not finished or have a
 * refund still going through: nothing changed, and no money moved.
 */
export const ordersOpen = (count: number): AppError =>
  new AppError(
    409,
    'ORDERS_OPEN',
    `This branch still has ${count} open ${count === 1 ? 'order' : 'orders'} or unfinished refunds. Finish them, then try again.`,
    { kind: 'ordersOpen', count },
  );

/** `field` names the top-level request field at fault (`customerPhone`, `email`), when there is one. */
export const validationError = (message: string, field?: string): AppError =>
  new AppError(400, 'VALIDATION_ERROR', message, field ? { field } : undefined);

export const rowsInvalid = (field: string, rows: RowsErrorDetails['rows']): AppError =>
  new AppError(400, 'VALIDATION_ERROR', rows[0]?.message ?? 'The request is invalid.', {
    kind: 'rows',
    field,
    rows,
  });

export const badRequest = (message: string): AppError => new AppError(400, 'BAD_REQUEST', message);
export const unauthorized = (message = 'Please sign in to continue.'): AppError =>
  new AppError(401, 'UNAUTHORIZED', message);

export const forbidden = (message = 'You do not have permission to do that.'): AppError =>
  new AppError(403, 'FORBIDDEN', message);

export const notFound = (message = 'We could not find what you were looking for.'): AppError =>
  new AppError(404, 'NOT_FOUND', message);

/** The body is over JSON_BODY_LIMIT_BYTES: refused on its declared length (app.ts) or by body-parser (errorHandler). */
export const payloadTooLarge = (): AppError =>
  new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');

/**
 * Too many requests from one account or address in the window (middleware/rateLimit.ts). The log line says which
 * limiter refused and whether it counted an account or an address, so a burst can be told apart. Only the first
 * refusal per key per window logs at warn: a client hammering the limit would otherwise write a line per request.
 */
export const rateLimited = (
  limiter: string,
  keyedBy: 'user' | 'ip',
  retryAfterSeconds: number,
  firstInWindow: boolean,
): AppError =>
  new AppError(
    429,
    'RATE_LIMITED',
    'Too many requests. Please wait a minute and try again.',
    { kind: 'rateLimit', retryAfterSeconds },
    { limiter, keyedBy },
    firstInWindow ? undefined : 'debug',
  );

/**
 * A customer already holding max_pending_checkouts unpaid checkouts (orders_cap_pending_checkouts, security scan F6):
 * the wait is until their oldest hold lapses.
 */
export const pendingCheckoutsLimit = (retryAfterSeconds: number): AppError =>
  new AppError(
    429,
    'RATE_LIMITED',
    'You have too many checkouts waiting for payment. Please try again in a few minutes.',
    { kind: 'rateLimit', retryAfterSeconds },
    { limiter: 'pending-checkouts', keyedBy: 'user' },
  );

/** A phone code past one of its daily bounds (claim_phone_code): they count the last day, so a minute changes nothing. */
export const phoneCodeLimit = (retryAfterSeconds: number): AppError =>
  new AppError(
    429,
    'RATE_LIMITED',
    'Too many codes were asked for today. Please try again tomorrow.',
    { kind: 'rateLimit', retryAfterSeconds },
    { limiter: 'phone-code', keyedBy: 'user' },
  );

/**
 * The key already placed an order, and this request asks for something else under it (a cart changed after a Pay
 * whose answer was lost). Refused rather than replayed, so the customer is never told they paid for items the
 * kitchen will not see.
 */
export const idempotencyKeyReused = (orderId: string, orderNumber: number): AppError =>
  new AppError(
    409,
    'IDEMPOTENCY_KEY_REUSED',
    `Your earlier order #${orderNumber} already went through. Place the order again to get what is in your cart now.`,
    { orderId, orderNumber },
  );

/** The client build is older than site_settings.min_client_version: it must reload to get the current one. */
export const clientOutdated = (): AppError =>
  new AppError(
    426,
    'CLIENT_OUTDATED',
    'A new version of KhaNha is available. Refresh the page to continue.',
  );

/** The customer asked for more than is left. Names the item so they know exactly which line to change. */
export const insufficientStock = (menuItemId: string, name: string, available: number): AppError =>
  new AppError(
    400,
    'INSUFFICIENT_STOCK',
    available === 0
      ? `${name} just sold out.`
      : `Only ${available} ${name} left. Reduce the quantity in your cart.`,
    { menuItemId, name, available },
  );

/** A stock adjustment would take an item below zero (adjust_stock): names what is left so staff can correct it. */
export const stockBelowZero = (menuItemId: string, name: string, available: number): AppError =>
  new AppError(
    400,
    'INSUFFICIENT_STOCK',
    `Only ${available} ${name} left: you cannot remove more than that.`,
    { menuItemId, name, available },
  );

/** A required choice was left empty (and the group has no default): "Choose your Size for Cold Coffee." */
export const modifierRequired = (
  menuItemId: string,
  name: string,
  group: string | null,
): AppError =>
  new AppError(
    400,
    'MODIFIER_REQUIRED',
    group ? `Choose your ${group} for ${name}.` : `Choose the options for ${name}.`,
    { kind: 'modifier', menuItemId, name, group },
  );

/**
 * The options chosen for an item cannot be ordered: one is sold out or no longer offered, a group got too many, or
 * (with options switched off for the store) any option at all. The client asks the customer to choose again.
 */
export const modifierInvalid = (menuItemId: string, name: string, group: string | null): AppError =>
  new AppError(
    400,
    'MODIFIER_INVALID',
    group
      ? `The ${group} chosen for ${name} can't be ordered. Please choose again.`
      : `The options chosen for ${name} can't be ordered. Please choose again.`,
    { kind: 'modifier', menuItemId, name, group },
  );

/** A pre-order without options needs, for each of an item's option groups, the choice its batch is cooked with. */
export const modifierChoiceRequired = (): AppError =>
  new AppError(
    400,
    'MODIFIER_CHOICE_REQUIRED',
    'Customers may not choose options here, so pick the choice each item is made with.',
    { field: 'items' },
  );

/** Which run or item a pre-order refusal is about (P7-B.5); `available` is what the run can still take of it. */
type PreorderRefusal = Partial<Omit<PreorderErrorDetails, 'kind'>>;

const preorderDetails = (detail: PreorderRefusal): PreorderErrorDetails => ({
  kind: 'preorder',
  runId: detail.runId ?? null,
  menuItemId: detail.menuItemId ?? null,
  name: detail.name ?? null,
  available: detail.available ?? null,
});

/** A pre-order cart for a run that is not taking orders (not open yet, past its cutoff, skipped or gone). */
export const orderWindowClosed = (detail: PreorderRefusal = {}): AppError =>
  new AppError(
    400,
    'ORDER_WINDOW_CLOSED',
    detail.name
      ? `${detail.name} is a pre-order item, and its pre-order is not taking orders now.`
      : 'This pre-order is not taking orders now.',
    preorderDetails(detail),
  );

/** A cart holding a pre-order's items with anything else: ordinary items, or another pre-order's. */
export const orderWindowMixed = (detail: PreorderRefusal = {}): AppError =>
  new AppError(
    400,
    'ORDER_WINDOW_MIXED',
    'A pre-order is placed on its own: order these items separately.',
    preorderDetails(detail),
  );

/** A run with no places left, or an item of it with too few left. */
export const orderWindowFull = (detail: PreorderRefusal = {}): AppError =>
  new AppError(
    409,
    'ORDER_WINDOW_FULL',
    detail.name
      ? `Only ${String(detail.available ?? 0)} more ${detail.name} can be pre-ordered.`
      : 'This pre-order is full.',
    preorderDetails(detail),
  );

/** Options chosen for a pre-order item whose window cooks one fixed choice. */
export const modifiersNotAllowed = (menuItemId: string, name: string): AppError =>
  new AppError(
    400,
    'MODIFIERS_NOT_ALLOWED',
    `${name} is made one way for this pre-order: remove its options.`,
    { kind: 'modifier', menuItemId, name, group: null },
  );

/** "Start batch" before the run's cutoff: orders may still arrive. */
export const batchTooEarly = (): AppError =>
  new AppError(
    409,
    'INVALID_STATUS_TRANSITION',
    'Orders can still arrive until the cutoff. Start the batch after it.',
  );

/** A pre-order's run whose pickup has ended: there is nothing left to move or skip. */
export const pickupOver = (): AppError =>
  new AppError(
    409,
    'INVALID_STATUS_TRANSITION',
    'This pickup is over and can no longer be changed.',
  );

/** An item switched off, by the API's check or by create_checkout's when it was switched off in between. */
export const itemUnavailable = (menuItemId: string, name: string): AppError =>
  new AppError(
    400,
    'ITEM_UNAVAILABLE',
    `${name} is currently unavailable. Please remove it from your cart.`,
    {
      menuItemId,
      name,
      available: 0,
    },
  );

/**
 * The store already has the most live items it may (MENU_ITEMS_MAX, enforced by the menu_items_enforce_cap trigger):
 * from a new item, a new branch copying a template, or a template push. Nothing is created.
 */
export const menuFull = (max: number): AppError =>
  new AppError(
    409,
    'MENU_FULL',
    `A menu can have at most ${max} items. Archive one before adding another.`,
    { kind: 'menuFull', max },
  );

/** The store (or the platform) already has max_active_announcements posted slides not yet ended. Nothing changes. */
export const announcementLimitReached = (max: number): AppError =>
  new AppError(
    409,
    'ANNOUNCEMENT_LIMIT_REACHED',
    `At most ${max} posted slides can be up or scheduled at once. End or delete one first.`,
  );

/** The account already keeps max_favourite_stores stores (P12.3). Nothing changes. */
export const favouritesLimitReached = (max: number): AppError =>
  new AppError(
    409,
    'FAVOURITES_LIMIT_REACHED',
    `My restaurants can hold at most ${max} places. Remove one first.`,
    { kind: 'favouritesLimit', max },
  );

/** Another store already has the slug a new branch asked for (or was given from its name). */
export const slugTaken = (
  message = 'Another store already uses that web address. Choose another.',
): AppError => new AppError(409, 'SLUG_TAKEN', message, { field: 'slug' });

/** A WhatsApp link asked for at a store with no live number, or with WhatsApp off (P7-B.3a). */
export const whatsappNotAvailable = (): AppError =>
  new AppError(409, 'WHATSAPP_NOT_AVAILABLE', 'This café is not on WhatsApp yet.');

/** A WhatsApp number id another store already holds (P7-B.3a). */
export const whatsappNumberTaken = (): AppError =>
  new AppError(409, 'WHATSAPP_NUMBER_TAKEN', 'Another store already has that WhatsApp number.', {
    field: 'phoneNumberId',
  });

/** A staff reply more than 24 hours after the customer last wrote: Meta takes only a paid template then (P7-B.3b). */
export const chatWindowClosed = (): AppError =>
  new AppError(
    409,
    'CHAT_WINDOW_CLOSED',
    "It's been more than 24 hours since this customer wrote, so WhatsApp won't deliver a reply.",
  );

/** A staff reply to a chat the bot has again (released, handed back, or the inbox turned off) (P7-B.3b). */
export const chatNotInInbox = (): AppError =>
  new AppError(409, 'CHAT_NOT_IN_INBOX', 'This chat went back to the bot.');

/** The customer handed the chat over again since the member opened it: the reply or hand-back was for the old one. */
export const chatHandedOverAgain = (): AppError =>
  new AppError(
    409,
    'CHAT_HANDED_OVER_AGAIN',
    'The customer asked for the café again. Read their new messages first.',
  );

/** The same draft again while its first send has no answer from Meta (still running, or timed out): never sent twice. */
export const replyUnconfirmed = (): AppError =>
  new AppError(
    409,
    'REPLY_UNCONFIRMED',
    'This reply may not have reached the customer. Check the chat before you write it again.',
  );

/** An admin route, from an admin who has not entered a second factor this sign-in (P7.4a PR 04). */
export const mfaRequired = (): AppError =>
  new AppError(403, 'MFA_REQUIRED', 'Enter the code from your authenticator app to continue.');

/**
 * POST /api/me/email/verified with a token that does not prove this account's address now: no fresh emailed code or
 * Google sign-in, or one for another address (P15 part 03). The client asks for a new code.
 */
export const emailProofInvalid = (): AppError =>
  new AppError(400, 'EMAIL_PROOF_INVALID', 'We could not confirm your email. Ask for a new code.');

/** An emailed code that is wrong, expired or already used (P15 part 03); the same words the client shows for its own. */
export const codeInvalid = (): AppError =>
  new AppError(400, 'CODE_INVALID', 'That code is wrong or has expired.', { field: 'code' });

/** A number another customer's account has proved already: one person, one phone (P15, the user, 18 December 2026). */
export const phoneTaken = (): AppError =>
  new AppError(409, 'PHONE_TAKEN', 'This number is already verified on another account.', {
    field: 'phone',
  });

/** Ordering needs what `details` names proved first (flags verify_email_to_order, verify_phone_to_order). */
export const verificationRequired = (needs: Omit<VerificationDetails, 'kind'>): AppError =>
  new AppError(
    403,
    'VERIFICATION_REQUIRED',
    needs.email
      ? 'Please verify your email before ordering.'
      : 'Please verify your phone number before ordering.',
    { kind: 'verification', ...needs },
  );

/** An owner invite for a brand that has its owner already: an invite never replaces one (P7.4a D4). */
export const brandHasOwner = (): AppError =>
  new AppError(409, 'BRAND_HAS_OWNER', 'That restaurant already has an owner.');

/**
 * A publish refused because the store is not ready, or a change that would make a published store unready (an
 * empty week); `missing` says what it needs.
 */
export const storeNotReady = (
  missing: string[],
  message = 'Add an address, weekly hours and at least one available item before publishing.',
): AppError => new AppError(409, 'STORE_NOT_READY', message, { kind: 'storeNotReady', missing });

/** A photo upload refused: a type, size or content the API does not take, or a step out of order. */
export const uploadInvalid = (message: string, reason: UploadInvalidDetails['reason']): AppError =>
  new AppError(400, 'UPLOAD_INVALID', message, { kind: 'uploadInvalid', reason });

/** The email already works at the store, or already has an open invite there (P2.2). */
export const membershipExists = (): AppError =>
  new AppError(
    409,
    'MEMBERSHIP_EXISTS',
    'That person is already on the team or has an open invite.',
  );

/**
 * The store is closed, by the API's check or by create_checkout's when it closed in between. `opening` is the next
 * opening when the schedule knows it: the message names it ("Campus Cafe opens at 9:00 AM") and the details carry it.
 */
export const storeClosed = (
  storeName: string,
  opening?: { nextChangeAt: Date; when: string },
): AppError =>
  opening
    ? new AppError(400, 'STORE_CLOSED', `${storeName} opens ${opening.when}.`, {
        kind: 'storeClosed',
        nextChangeAt: opening.nextChangeAt.toISOString(),
      })
    : new AppError(
        400,
        'STORE_CLOSED',
        `${storeName} is closed right now. Please come back when it opens.`,
      );

/** The store paused new orders (P2.5): "Campus Cafe has paused new orders. Back at 3:40 PM." */
export const storePaused = (
  storeName: string,
  back: { pausedUntil: Date; when: string } | null,
): AppError =>
  new AppError(
    409,
    'STORE_PAUSED',
    back
      ? `${storeName} has paused new orders. Back ${back.when}.`
      : `${storeName} has paused new orders.`,
    { kind: 'storePaused', pausedUntil: back?.pausedUntil.toISOString() ?? null },
  );

/**
 * An item's price is not the one the customer saw (a cart line's `expectedUnitPrice`), or it changed between the API's
 * read (the amount charged) and create_checkout's, which refuses to store any other price. No `details`: the message
 * names the item and its new price, and the cart reprices on the next menu read.
 */
export const priceChanged = (menuItemId: string, name: string, price: number): AppError =>
  new AppError(
    409,
    'PRICE_CHANGED',
    `The price of ${name} just changed to ₹${price}. Please review your order.`,
    undefined,
    { menuItemId },
  );
