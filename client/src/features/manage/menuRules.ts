import type { ManagedMenuItem } from '../../types/api';

/** Whole rupees only, as the API wants; null for anything else so the form says so before the round-trip. */
export const parsePrice = (text: string): number | null =>
  /^\d+$/.test(text.trim()) ? Number(text) : null;

/** A whole number from 0 to `max` (stock, extra minutes), or null. */
export const parseWhole = (text: string, max: number): number | null =>
  /^\d+$/.test(text.trim()) && Number(text) <= max ? Number(text) : null;

/** The editor lists live items only: an archived one is read-only and has no controls. */
export const liveItems = (items: ManagedMenuItem[]) => items.filter((i) => !i.archivedAt);

export const categoryNames = (items: ManagedMenuItem[]): string[] => [
  ...new Set(items.map((i) => i.category).filter(Boolean)),
];

export function filterItems(items: ManagedMenuItem[], query: string, category: string | null) {
  const q = query.trim().toLowerCase();
  // A chosen category whose last item was moved out has no chip any more: treat it as "All", not an empty list.
  const active = category && items.some((i) => i.category === category) ? category : null;
  return items.filter(
    (i) => (!active || i.category === active) && (!q || i.name.toLowerCase().includes(q)),
  );
}

/**
 * Swaps an item with its neighbour in the same category (the menu is grouped by category, so a move never crosses
 * one). Null at an edge: the button is disabled there.
 */
export function moveItem(
  items: ManagedMenuItem[],
  id: string,
  direction: -1 | 1,
): ManagedMenuItem[] | null {
  const from = items.findIndex((i) => i.id === id);
  if (from < 0) return null;
  let to = from + direction;
  while (items[to] && items[to]!.category !== items[from]!.category) to += direction;
  if (!items[to]) return null;
  const next = [...items];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** Whether the item has a neighbour to swap with in that direction. */
export const canMove = (items: ManagedMenuItem[], id: string, direction: -1 | 1) =>
  moveItem(items, id, direction) !== null;
