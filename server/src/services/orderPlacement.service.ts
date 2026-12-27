import { type QuoteInput } from '../schemas/order.schema';
import type { AuthUser } from '../types/auth';
import type { Tables } from '../types/database';
import {
  AppError,
  insufficientStock,
  itemUnavailable,
  modifierInvalid,
  modifierRequired,
  modifiersNotAllowed,
  notFound,
  priceChanged,
  storeClosed,
  storePaused,
  validationError,
  verificationRequired,
  pendingCheckoutsLimit,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { paiseToRupees } from '../utils/money';
import { selectOrders } from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { priceLine } from '../domain/pricing';
import { isEnabled } from './flags.service';
import { estimateFor } from './eta.service';
import { invalidateMenus } from './menu.service';
import { loadItemModifiers, type ItemModifiers } from './modifier.service';
import { getSettings } from './settings.service';
import { describeWhen } from '../domain/schedule';
import { computeOpenState, loadSchedule } from './schedule.service';
import { getStore } from './store.service';
import { loadPreorders } from './orderWindow.service';
import { cartRun, preorderPlacementError } from './preorder.service';
import { lookupUserName } from './order.service';

/**
 * Placing an order: the reads, the checks and the pricing a checkout runs before create_checkout (split from
 * order.service.ts, which moves and lists orders).
 */

type MenuItem = Tables<'menu_items'>;

/**
 * One checked line, in the shape the create_checkout database function takes. `unit_price_paise` is the price this request
 * charged for: create_checkout stores its own read of menu_items and refuses the order (PRICE_CHANGED) if that differs.
 */
type OrderLine = {
  menu_item_id: string;
  name: string;
  quantity: number;
  unit_price_paise: number;
  modifier_option_ids: string[];
  note: string | null;
};

/** What placing an order reads first, in one round trip: everything the checks and the pricing need. */
type OrderReads = Awaited<ReturnType<typeof readOrderInputs>>;

/**
 * The reads createCheckout and quoteCheckout start from. None depends on another, so they go out together: one round
 * trip to the database instead of one each (test/api/order-reads.test.ts).
 */
export async function readOrderInputs(user: AuthUser, input: QuoteInput) {
  // Ids that are not UUIDs (e.g. a cart saved before the move to Supabase) cannot exist, so they are not queried.
  const ids = input.items.map((line) => line.menuItemId).filter(isUuid);
  const now = new Date();
  const [
    existing,
    settings,
    store,
    schedule,
    customerName,
    menuItems,
    modifiersOn,
    preordersOn,
    windows,
  ] = await Promise.all([
    input.idempotencyKey
      ? selectOrders()
          .eq('user_id', user.id)
          .eq('idempotency_key', input.idempotencyKey)
          .maybeSingle()
          .throwOnError()
          .then(({ data }) => data)
      : null,
    // A site setting, read through the cache: an admin's change can take up to the 10 s TTL on other instances, which
    // is harmless for a cap this generous.
    getSettings(),
    getStore(input.storeId),
    // Uncached, like the store: a write never reads through the cache.
    loadSchedule(input.storeId),
    input.customerName ?? lookupUserName(user.id),
    supabaseAdmin
      .from('menu_items')
      .select()
      .in('id', ids)
      .throwOnError()
      .then(({ data }) => data),
    // Options (P3.2) where the store's flag is on, evaluated as the menu evaluates it (the store alone), so checkout
    // never disagrees with what the menu showed; the database is told the same answer.
    isEnabled('modifiers', { storeId: input.storeId }),
    // Pre-orders (P7-B.5): dark until the flag is on, when an item of a live window is sold only through its runs.
    isEnabled('order_windows', { storeId: input.storeId }),
    isUuid(input.storeId) ? loadPreorders(input.storeId, now) : [],
  ]);
  return {
    existing,
    settings,
    store,
    schedule,
    customerName,
    menuItems,
    modifiersOn,
    preordersOn,
    windows,
    now,
  };
}

/**
 * P15 parts 06 and 08: while verify_email_to_order is on, an account whose email is not proved may not place an order;
 * while verify_phone_to_order is on, the order's contact number must be the account's proved one (an admin is not asked:
 * docs/PERMISSIONS.md). Both missing are named at once; the client proves the email first, then the number it was
 * given, and places the order again. A replay of one already placed still answers (checked before this).
 */
export async function requireVerifiedToOrder(
  user: AuthUser,
  storeId: string,
  customerPhone?: string,
): Promise<void> {
  const ctx = { userId: user.id, role: user.role, storeId };
  const [emailOn, phoneOn] = await Promise.all([
    isEnabled('verify_email_to_order', ctx),
    // An admin still owed a second factor is a customer for now (requireAuth), but never verifies a phone either.
    user.role === 'ADMIN' || user.adminMfaPending ? false : isEnabled('verify_phone_to_order', ctx),
  ]);
  if (!emailOn && !phoneOn) return;
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('email_verified_at, phone, phone_verified_at')
    .eq('id', user.id)
    .single()
    .throwOnError();
  const email = emailOn && data.email_verified_at === null;
  // Digits only: 919876543210 and +919876543210 are the same number.
  const digits = (value: string | null) => (value ?? '').replace(/\D/g, '');
  const phone =
    phoneOn &&
    (data.phone_verified_at === null || digits(customerPhone ?? data.phone) !== digits(data.phone));
  if (email || phone) throw verificationRequired({ email, phone });
}

/**
 * The checks before any stock is touched, then the lines priced from the database: the lines limit, the store open and
 * not paused, each item on this store's menu, its options, and any price the customer saw. The database checks the
 * store, availability and prices again under its own locks.
 */
export async function priceOrder(reads: OrderReads, input: QuoteInput) {
  const { settings, store, schedule, menuItems, modifiersOn, now } = reads;
  const maxLines = settings.max_lines_per_order;
  if (input.lineCount > maxLines)
    throw validationError(`An order can have at most ${maxLines} items.`);

  // Another store's item is not on this store's menu: it is "not found" here, so an order never mixes stores and
  // never draws down another store's stock.
  const byId = new Map(
    menuItems.filter((item) => item.store_id === store.id).map((item) => [item.id, item]),
  );
  const run = cartRun(reads, input, byId);
  // A pre-order skips the store's hours and pause: its window is the rule (the user, 15 December 2026).
  if (!run) {
    const { state, nextChangeAt } = computeOpenState(store, schedule, now);
    if (state === 'PAUSED')
      throw storePaused(store.name, pausedBack(nextChangeAt, now, store.timezone));
    if (state !== 'OPEN' && state !== 'CLOSING_SOON')
      throw storeClosed(
        store.name,
        nextChangeAt
          ? { nextChangeAt, when: describeWhen(nextChangeAt, now, store.timezone) }
          : undefined,
      );
  }
  // A note only where the café takes notes and, for a pre-order, its window too (create_checkout checks again).
  if (!store.allow_order_notes || (run && !run.window.allowNotes)) {
    if (input.note) throw validationError(NOTES_OFF, 'note');
    if (input.items.some((line) => line.note)) throw validationError(NOTES_OFF, 'items');
  }
  if (run && !run.window.allowModifiers) {
    const chose = input.items.find((line) => line.modifierOptionIds.length > 0);
    if (chose)
      throw modifiersNotAllowed(chose.menuItemId, byId.get(chose.menuItemId)?.name ?? 'This item');
  }
  const modifiers = modifiersOn ? await loadItemModifiers(store.id, [...byId.keys()]) : null;
  // A window without options cooks each item's fixed choice: it is priced with it, as create_checkout prices it.
  const fixed =
    run && !run.window.allowModifiers && modifiers
      ? (menuItemId: string) => run.window.items.get(menuItemId)?.fixedOptionIds ?? []
      : undefined;
  const priced = priceLines(
    input.items,
    byId,
    store.id,
    store.max_quantity_per_item,
    modifiers,
    fixed,
  );
  return { ...priced, run };
}

const NOTES_OFF = 'Notes are not taken with this order.';

/**
 * A refusal from create_checkout as the customer's error: the same answers the checks before it give.
 * Anything else is returned as it is.
 */
export function placementError(err: unknown, store: { name: string; timezone: string }): unknown {
  // The loser of a race for the last units is told exactly which item and how many are left.
  const stock = raisedByDatabase(err, 'INSUFFICIENT_STOCK');
  if (stock)
    return insufficientStock(String(stock.menuItemId), String(stock.name), Number(stock.available));
  // The price moved after this request priced it: nothing was placed, and the customer sees the new price.
  const changed = raisedByDatabase(err, 'PRICE_CHANGED');
  if (changed)
    return priceChanged(String(changed.menuItemId), String(changed.name), Number(changed.price));
  // An option changed between the checks and the database's read (sold out, removed, a group's rule).
  for (const [code, refuse] of [
    ['MODIFIER_REQUIRED', modifierRequired],
    ['MODIFIER_INVALID', modifierInvalid],
  ] as const) {
    const refused = raisedByDatabase(err, code);
    if (refused)
      return refuse(
        String(refused.menuItemId),
        String(refused.name),
        refused.group ? String(refused.group) : null,
      );
  }
  // Switched off or closed after the checks: the same refusals those checks give.
  const unavailable = raisedByDatabase(err, 'ITEM_UNAVAILABLE');
  if (unavailable) return itemUnavailable(String(unavailable.menuItemId), String(unavailable.name));
  if (raisedByDatabase(err, 'STORE_CLOSED')) return storeClosed(store.name);
  // Paused or stopped trading while this request ran: the same answers as the checks.
  const paused = raisedByDatabase(err, 'STORE_PAUSED');
  if (paused) {
    const until = paused.pausedUntil ? new Date(String(paused.pausedUntil)) : null;
    return storePaused(store.name, pausedBack(until, new Date(), store.timezone));
  }
  if (raisedByDatabase(err, 'NOT_FOUND')) return notFound('Store not found.');
  const held = raisedByDatabase(err, 'TOO_MANY_PENDING_CHECKOUTS');
  if (held) return pendingCheckoutsLimit(Number(held.retryAfterSeconds));
  const preorder = preorderPlacementError(err);
  if (preorder) return preorder;
  const options = raisedByDatabase(err, 'MODIFIERS_NOT_ALLOWED');
  if (options) return modifiersNotAllowed(String(options.menuItemId), String(options.name));
  if (raisedByDatabase(err, 'NOTE_NOT_ALLOWED')) return validationError(NOTES_OFF, 'note');
  return err;
}

/** The wait for this cart at its store now (P6.1): each line's item's extra time, from the items already read. */
export function cartEta(reads: OrderReads, input: QuoteInput) {
  const offsets = new Map(reads.menuItems.map((item) => [item.id, item.prep_offset_minutes]));
  return estimateFor(
    reads.store,
    input.items.map((line) => ({
      quantity: line.quantity,
      prepOffset: offsets.get(line.menuItemId) ?? 0,
    })),
  );
}

/**
 * The promise for a paid order as its money lands (P6.1): its lines at its store, with the queue as it is now; the
 * high end, as the placement used to pass it. confirmPaidOrder hands it to confirm_payment.
 */
export async function paidOrderEtaMinutes(orderId: string, storeId: string): Promise<number> {
  const [store, { data: lines }] = await Promise.all([
    getStore(storeId),
    supabaseAdmin
      .from('order_items')
      .select('quantity, item:menu_items (prep_offset_minutes)')
      .eq('order_id', orderId)
      .throwOnError(),
  ]);
  const eta = await estimateFor(
    store,
    lines.map((line) => ({
      quantity: line.quantity,
      prepOffset: line.item?.prep_offset_minutes ?? 0,
    })),
  );
  return eta.high;
}

/** When a pause ends, for STORE_PAUSED's message; null for a pause until resumed. */
function pausedBack(until: Date | null, now: Date, timeZone: string) {
  return until ? { pausedUntil: until, when: describeWhen(until, now, timeZone) } : null;
}

/**
 * Checks each requested line and prices the order in paise from the items just read, for the payment. Every refusal
 * names the item (or, when the item is gone, identifies it by id) so the client can point at the exact cart line.
 * Lines arrive merged by item and options; the quantity cap counts all of an item's lines. A line's price is the item's
 * plus its options' (domain/pricing.ts; with `modifiers` null, the store offers none and options sent are refused).
 */
function priceLines(
  requested: QuoteInput['items'],
  byId: Map<string, MenuItem>,
  storeId: string,
  maxQuantity: number,
  modifiers: ItemModifiers | null,
  // A pre-order's fixed choices (P7-B.5), priced instead of the options sent (none may be sent there).
  fixedOptions?: (menuItemId: string) => string[],
): { lines: OrderLine[]; totalPaise: number } {
  const perItem = new Map<string, number>();
  for (const { menuItemId, quantity } of requested)
    perItem.set(menuItemId, (perItem.get(menuItemId) ?? 0) + quantity);
  let totalPaise = 0;
  const lines = requested.map(
    ({ menuItemId, quantity, expectedUnitPrices, modifierOptionIds, note }) => {
      const item = byId.get(menuItemId);
      if (!item) {
        throw new AppError(400, 'ITEM_NOT_FOUND', 'One of the items is no longer on the menu.', {
          menuItemId,
          available: 0,
        });
      }
      if (!item.is_available) throw itemUnavailable(menuItemId, item.name);
      if ((perItem.get(menuItemId) ?? quantity) > maxQuantity) {
        throw validationError(
          `You can order at most ${maxQuantity} of ${item.name}. Please reduce the quantity in your cart.`,
        );
      }
      const groups = (modifiers?.groupIds.get(menuItemId) ?? []).flatMap((id) => {
        const group = modifiers?.groups.get(id);
        return group ? [group] : [];
      });
      const priced = priceLine(
        item.price_paise,
        groups,
        fixedOptions ? fixedOptions(menuItemId) : modifierOptionIds,
        modifiers !== null,
      );
      if (!priced.ok) {
        // As for a changed price: the checkout reloads the menu, which must not be the cached copy that offered it.
        invalidateMenus(storeId);
        const refuse = priced.code === 'MODIFIER_REQUIRED' ? modifierRequired : modifierInvalid;
        throw refuse(menuItemId, item.name, priced.groupName ?? null);
      }
      // The customer saw another price (a cart kept from before a price change): refused before any charge.
      const price = paiseToRupees(priced.unitPricePaise);
      if (expectedUnitPrices.some((expected) => expected !== price)) {
        // The checkout reloads the menu after this refusal: a cached menu would show the old price and be refused again.
        invalidateMenus(storeId);
        throw priceChanged(menuItemId, item.name, price);
      }
      totalPaise += priced.unitPricePaise * quantity;
      return {
        menu_item_id: menuItemId,
        name: item.name,
        quantity,
        unit_price_paise: priced.unitPricePaise,
        modifier_option_ids: modifierOptionIds,
        note: note ?? null,
      };
    },
  );
  return { lines, totalPaise };
}
