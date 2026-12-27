import type {
  CheckoutInput,
  MenuItem,
  MenuResponse,
  ModifierGroup,
  PreorderRun,
} from '../../types/api';
import type { CartLine, CartOption, CartRun } from './cartStore';

/** The store's limits as the menu serves them (`MenuResponse.rules`): the per-line cap and the "Only N left" point. */
export type CartLimits = NonNullable<MenuResponse['rules']>;

type Stockable = Pick<MenuItem, 'isAvailable' | 'stockQuantity'>;

/**
 * How many of a menu item a customer can add right now:
 * 0 when it is unavailable, its stock when tracked, null when there is no stock limit.
 */
export function availableQuantity(item: Stockable): number | null {
  return item.isAvailable ? item.stockQuantity : 0;
}

/** True for an in-stock item that is about to run out ("Only N left"). */
export function isLowStock<T extends Stockable>(
  item: T,
  limits: CartLimits,
): item is T & { stockQuantity: number } {
  return (
    item.isAvailable &&
    item.stockQuantity !== null &&
    item.stockQuantity <= limits.lowStockThreshold
  );
}

/** "Sold out" when tracked stock ran out, "Unavailable" when the shop switched the item off. */
export function unavailableLabel(item: Pick<MenuItem, 'stockQuantity'>): string {
  return item.stockQuantity === 0 ? 'Sold out' : 'Unavailable';
}

/** The most of one item a cart may hold: its stock limit when there is one, otherwise the per-order cap. */
export function lineLimit(maxQuantity: number | null | undefined, limits: CartLimits): number {
  return Math.min(limits.maxQuantityPerItem, maxQuantity ?? limits.maxQuantityPerItem);
}

export type LineProblem =
  { kind: 'sold-out' } | { kind: 'over-limit'; available: number } | { kind: 'choose-again' };

type ProblemLine = Pick<CartLine, 'lineKey' | 'menuItemId' | 'quantity' | 'maxQuantity'> &
  Partial<Pick<CartLine, 'optionsStale'>>;

/**
 * Whether a line's options can no longer be ordered as chosen, by create_checkout's rules: an option gone or switched
 * off, a group past its most, or a required group short with no default left to fill it (the server fills a
 * default), or a price that would come out below zero. Checked on every menu load so the line is flagged before Pay,
 * not after a refusal.
 */
export function optionsUnorderable(
  item: Pick<MenuItem, 'modifierGroupIds' | 'price'>,
  groups: Record<string, ModifierGroup>,
  options: Pick<CartOption, 'id'>[],
): boolean {
  const itemGroups = (item.modifierGroupIds ?? []).flatMap((id) => groups[id] ?? []);
  const chosen = new Set(options.map((o) => o.id));
  const offered = itemGroups.flatMap((g) => g.options.filter((o) => o.isAvailable));
  if (options.some((o) => !offered.some((x) => x.id === o.id))) return true;
  // The price create_checkout would charge: base plus each group's picks, a required group left empty taking its defaults.
  let price = item.price;
  const short = itemGroups.some((g) => {
    let picked = g.options.filter((o) => chosen.has(o.id));
    if (picked.length > g.maxSelect) return true;
    if (picked.length === 0 && g.minSelect > 0)
      picked = g.options.filter((o) => o.isDefault && o.isAvailable).slice(0, g.maxSelect);
    price += picked.reduce((sum, o) => sum + o.priceDelta, 0);
    return picked.length < g.minSelect;
  });
  // A negative price is refused by priceLine (MODIFIER_INVALID), so the line must be chosen again.
  return short || price < 0;
}

/** The most this line may hold: its item's limit less what the item's other lines in `lines` hold. */
export function lineAllowance(
  line: ProblemLine,
  limits: CartLimits,
  lines: ProblemLine[] = [line],
): number {
  const others = lines.reduce(
    (sum, l) =>
      l.menuItemId === line.menuItemId && l.lineKey !== line.lineKey ? sum + l.quantity : sum,
    0,
  );
  return lineLimit(line.maxQuantity, limits) - others;
}

/**
 * Why a cart line cannot be ordered as it stands, or null when it is fine. The limit is the item's, shared by all its
 * lines (`lines`, the whole cart): a line may hold what the item's other lines leave.
 */
export function lineProblem(
  line: ProblemLine,
  limits: CartLimits,
  lines: ProblemLine[] = [line],
): LineProblem | null {
  const limit = lineAllowance(line, limits, lines);
  if (limit <= 0) return { kind: 'sold-out' };
  if (line.optionsStale) return { kind: 'choose-again' };
  if (line.quantity > limit) return { kind: 'over-limit', available: limit };
  return null;
}

/** Short chip text for a flagged line: "Sold out" / "Only 1 left". */
export function problemLabel(problem: LineProblem): string {
  if (problem.kind === 'choose-again') return 'Choose again';
  return problem.kind === 'sold-out' ? 'Sold out' : `Only ${problem.available} left`;
}

/** Full sentence naming the item, matching the server's wording: "Only 1 Cheese Toast left." */
export function describeProblem(name: string, problem: LineProblem): string {
  if (problem.kind === 'choose-again')
    return `The options chosen for ${name} have changed: add it again.`;
  return problem.kind === 'sold-out'
    ? `${name} is sold out.`
    : `Only ${problem.available} ${name} left.`;
}

/** One sentence per flagged line, so a message never says "some item" without naming it. */
export function describeProblems(lines: CartLine[], limits: CartLimits): string {
  return lines
    .flatMap((line) => {
      const problem = lineProblem(line, limits, lines);
      return problem ? [describeProblem(line.name, problem)] : [];
    })
    .join(' ');
}

/** Caption under a stepper whose plus has stopped: the stock left, or the per-order cap. */
export function limitCaption(maxQuantity: number | null | undefined, limits: CartLimits): string {
  return maxQuantity !== null &&
    maxQuantity !== undefined &&
    maxQuantity < limits.maxQuantityPerItem
    ? `Only ${maxQuantity} available`
    : `Max ${limits.maxQuantityPerItem} per order`;
}

/** Server error codes that are about one specific cart line; `error.details` says which. */
const ITEM_ERROR_CODES: readonly string[] = [
  'INSUFFICIENT_STOCK',
  'ITEM_UNAVAILABLE',
  'ITEM_NOT_FOUND',
];

export function isItemErrorCode(code: string): boolean {
  return ITEM_ERROR_CODES.includes(code);
}

/**
 * The order's items: each line carries the price on screen, so a price moved since it was added is refused (409
 * PRICE_CHANGED) instead of charged. A line whose price the server could never accept (0 or fractional, kept in an
 * old persisted cart) sends none, so it is charged the database price as before, rather than a 400 on every retry.
 */
export function orderItems(lines: CartLine[], withNotes = false): CheckoutInput['items'] {
  return lines.map(({ menuItemId, quantity, unitPrice, options, note }) => ({
    menuItemId,
    quantity,
    // ₹0 only with options (Small −₹30 on a ₹30 item): an item alone is never free, so a plain ₹0 is an old cart's.
    ...(Number.isInteger(unitPrice) && (unitPrice > 0 || (unitPrice === 0 && options.length > 0))
      ? { expectedUnitPrice: unitPrice }
      : {}),
    // Only with options: a server or menu without modifiers never sees the field.
    ...(options.length ? { modifierOptionIds: options.map((o) => o.id) } : {}),
    // A note kept from a cart where notes were taken is dropped where they are not: the server would refuse it.
    ...(withNotes && note?.trim() ? { note: note.trim() } : {}),
  }));
}

// Pre-orders (P7-B.5): a cart is ASAP or one run, never both and never two runs; the server refuses a mixed cart
// (ORDER_WINDOW_MIXED), so the cart stops it first.

/** Whether a line for `run` (null: ASAP) may join this cart: an empty cart takes either kind. */
export function sameKind(
  cart: { lines: unknown[]; run: CartRun | null },
  run: CartRun | null,
): boolean {
  return cart.lines.length === 0 || (cart.run?.runId ?? null) === (run?.runId ?? null);
}

/** The runs an item can be added for now: open, and before their cutoff on this device's clock. */
export function openRuns(
  item: Pick<MenuItem, 'preorder'>,
  now: number = Date.now(),
): PreorderRun[] {
  return (item.preorder ?? []).filter(
    (run) => run.state === 'OPEN' && new Date(run.cutoffAt).getTime() > now,
  );
}

/** A menu run as the cart keeps it. */
export function toCartRun(run: PreorderRun): CartRun {
  return {
    runId: run.runId,
    name: run.name,
    cutoffAt: run.cutoffAt,
    pickupFrom: run.pickupFrom,
    pickupUntil: run.pickupUntil,
    allowNotes: run.allowNotes,
  };
}

/** A saved pre-order cart whose run has stopped taking orders: it cannot be placed, and says so. */
export function runClosed(run: CartRun | null, now: number = Date.now()): boolean {
  return run !== null && new Date(run.cutoffAt).getTime() <= now;
}

/** Whether this cart may carry notes: the store takes them, and a pre-order's run does too. */
export function notesAllowed(storeAllows: boolean, run: CartRun | null): boolean {
  return storeAllows && (run === null || run.allowNotes);
}
