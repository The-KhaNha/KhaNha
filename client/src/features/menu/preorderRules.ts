import type { MenuItem, PreorderRun } from '../../types/api';
import { openRuns } from '../cart/cartRules';
import { isCustomisable } from './modifierRules';

// Pre-orders on the menu (P7-B.5): a pre-order item is sold only for one of its runs, never for now.

/** The run a pre-order item's card names: the soonest open one, else the soonest to open; null for an ordinary item. */
export function cardRun(
  item: Pick<MenuItem, 'preorder'>,
  now: number = Date.now(),
): PreorderRun | null {
  return openRuns(item, now)[0] ?? item.preorder?.[0] ?? null;
}

/**
 * What tapping Add on a card does: an ordinary item adds for now (or opens its sheet for choices); a pre-order item
 * with one open run adds for it, with several opens the sheet to ask which pickup, and with none adds nothing (its card
 * says when orders open). A run that fixes the options adds without the sheet: there is nothing to choose.
 */
type CardAdd = { kind: 'ADD'; run: PreorderRun | null } | { kind: 'SHEET' } | { kind: 'NONE' };

export function cardAdd(
  item: Pick<MenuItem, 'preorder' | 'modifierGroupIds'>,
  now: number = Date.now(),
): CardAdd {
  if (!item.preorder) return isCustomisable(item) ? { kind: 'SHEET' } : { kind: 'ADD', run: null };
  const runs = openRuns(item, now);
  const [only] = runs;
  if (!only) return { kind: 'NONE' };
  if (runs.length > 1 || (only.allowModifiers && isCustomisable(item))) return { kind: 'SHEET' };
  return { kind: 'ADD', run: only };
}

/** Whether the item sheet offers the item's options for this run (null: an ordinary item, they are its own). */
export function optionsOffered(run: PreorderRun | null): boolean {
  return run === null || run.allowModifiers;
}

/**
 * The item as a line for `run` takes it: a run that makes it one fixed way prices its fixed choices in (`run.price`), so
 * the cart shows, and sends as the expected price, what checkout charges.
 */
export function itemForRun<T extends Pick<MenuItem, 'price'>>(item: T, run: PreorderRun | null): T {
  return run && !run.allowModifiers ? { ...item, price: run.price } : item;
}

/**
 * A menu item as `syncPrices` must read it for the cart's run (null: ASAP): on a fixed run, at the run's price and with
 * no groups, so a reprice adds no default choice on top of the fixed ones.
 */
export function pricedForRun(item: MenuItem, runId: string | null): MenuItem {
  const run = item.preorder?.find((r) => r.runId === runId);
  return run && !run.allowModifiers ? { ...itemForRun(item, run), modifierGroupIds: [] } : item;
}
