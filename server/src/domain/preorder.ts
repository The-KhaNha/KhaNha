import { ORDER_STATUSES } from '../types/enums';

/**
 * Pre-orders as checkout and the menu read them (P7-B.5; docs/PAYMENTS.md "Pre-orders"). Pure: the service loads a
 * store's live windows with their coming runs, and these rules pick the run a cart is for and the runs an item shows.
 * create_checkout decides again under the run's lock; these only choose what to ask it for and answer early.
 */

/**
 * Until when a pre-order's customer may cancel it, free: its run's cutoff, or the pickup a move gave it (cancel_until),
 * whichever is later (P7-B PR 14b). cancel_order applies the same rule on the database clock.
 */
export function preorderCancelUntil(run: { cutoff_at: string; cancel_until: string | null }): Date {
  return new Date(
    Math.max(Date.parse(run.cutoff_at), Date.parse(run.cancel_until ?? run.cutoff_at)),
  );
}

/**
 * The most runs the board's Pre-orders lane lists: run_status_counts answers a row per run and status, and the Data
 * API cuts silently at max_rows (1000, supabase/config.toml).
 */
export const RUNS_LISTED = Math.floor(1000 / ORDER_STATUSES.length);

/** One dated run of a window, not skipped, its cutoff still ahead. */
export interface PreorderRun {
  id: string;
  opensAt: Date;
  cutoffAt: Date;
  pickupFrom: Date;
  pickupUntil: Date;
}

/** A live (not deleted) pre-order of a store, with its items and its coming runs, soonest pickup first. */
export interface PreorderWindow {
  id: string;
  name: string;
  maxOrders: number | null;
  allowModifiers: boolean;
  allowNotes: boolean;
  items: Map<string, { maxQty: number | null; fixedOptionIds: string[] }>;
  runs: PreorderRun[];
}

type RunChoice =
  | { kind: 'ORDINARY' }
  | { kind: 'RUN'; window: PreorderWindow; run: PreorderRun }
  | { kind: 'CLOSED'; menuItemId?: string; runId?: string }
  | { kind: 'MIXED'; menuItemId?: string };

const isRunOpen = (run: PreorderRun, now: Date): boolean =>
  run.opensAt <= now && now < run.cutoffAt;

/**
 * The run a cart is for. A cart is ordinary, or every line is an item of one run's window. With `requestedRunId` (the
 * client picked the pickup) that run must be open; without it (a client from before pre-orders), the soonest open run
 * whose window has every item. A pre-order item in an ordinary cart, or two windows' items, is MIXED.
 */
export function chooseRun(
  windows: PreorderWindow[],
  itemIds: string[],
  requestedRunId: string | undefined,
  now: Date,
): RunChoice {
  if (requestedRunId) {
    for (const window of windows) {
      const run = window.runs.find((r) => r.id === requestedRunId);
      if (!run) continue;
      if (!isRunOpen(run, now)) return { kind: 'CLOSED', runId: run.id };
      const stranger = itemIds.find((id) => !window.items.has(id));
      return stranger ? { kind: 'MIXED', menuItemId: stranger } : { kind: 'RUN', window, run };
    }
    // Past its cutoff, skipped, deleted or never this store's: not taking orders.
    return { kind: 'CLOSED', runId: requestedRunId };
  }
  const preorderItems = itemIds.filter((id) => windows.some((w) => w.items.has(id)));
  if (preorderItems.length === 0) return { kind: 'ORDINARY' };
  if (preorderItems.length < itemIds.length)
    return { kind: 'MIXED', menuItemId: itemIds.find((id) => !preorderItems.includes(id)) };
  const candidates = windows
    .filter((w) => itemIds.every((id) => w.items.has(id)))
    .flatMap((window) =>
      window.runs.filter((run) => isRunOpen(run, now)).map((run) => ({ window, run })),
    )
    .sort((a, b) => a.run.pickupFrom.getTime() - b.run.pickupFrom.getTime());
  const first = candidates[0];
  if (first) return { kind: 'RUN', ...first };
  // No window has them all: two pre-orders' items. Otherwise their pre-order is not open.
  return windows.some((w) => itemIds.every((id) => w.items.has(id)))
    ? { kind: 'CLOSED', menuItemId: preorderItems[0] }
    : { kind: 'MIXED', menuItemId: preorderItems[0] };
}

/**
 * The runs the menu offers an item for, soonest pickup first: every open one, or when none is open the one that
 * opens next. Empty for an item in no live pre-order, and for one whose pre-orders have no coming run.
 */
export function runsForItem(
  windows: PreorderWindow[],
  itemId: string,
  now: Date,
): { window: PreorderWindow; run: PreorderRun; open: boolean }[] {
  const all = windows
    .filter((w) => w.items.has(itemId))
    .flatMap((window) => window.runs.map((run) => ({ window, run, open: isRunOpen(run, now) })));
  const open = all
    .filter((r) => r.open)
    .sort((a, b) => a.run.pickupFrom.getTime() - b.run.pickupFrom.getTime());
  if (open.length > 0) return open;
  const next = all
    .filter((r) => r.run.opensAt > now)
    .sort((a, b) => a.run.opensAt.getTime() - b.run.opensAt.getTime())[0];
  return next ? [next] : [];
}

/** "Fri 25 Dec, 5:00 pm" in the store's clock: absolute, because the order keeps the sentence for good. */
function formatCutoff(at: Date, timeZone: string): string {
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    })
      .format(at)
      // ICU versions differ on "pm" vs "PM" for en-IN; the order keeps this sentence, so it must not depend on one.
      .replace(/\b(AM|PM)\b/, (m) => m.toLowerCase())
  );
}

/** The pre-order rule as the customer agrees to it at checkout (P7-B.5): free until the cutoff, then nothing. */
export function preorderCancelSummary(cutoffAt: Date, timeZone: string): string {
  return `Free to cancel until ${formatCutoff(cutoffAt, timeZone)}. After that, no cancellation or refund.`;
}
