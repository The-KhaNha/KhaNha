import type { OrderPrepDto } from '../types/api';

const MINUTE_MS = 60 * 1000;

/** What the rule reads of a PLACED order. `category` is null for a line that matches on its item only. */
export interface PrepOrder {
  id: string;
  createdAt: string;
  lines: { menuItemId: string; name: string; category: string | null; quantity: number }[];
}

type Batch = NonNullable<OrderPrepDto['batch']>;

interface Ticket {
  id: string;
  at: number;
  lines: PrepOrder['lines'];
  items: ReadonlySet<string>;
  categories: ReadonlySet<string>;
}

/**
 * The order to cook a store's PLACED orders in (P7-B.8). Orders placed less than `groupMinutes` after a group's first
 * one are lined up alike next to alike: after each order comes the oldest one sharing a dish with it, else the oldest
 * sharing a category, else the oldest. A group is measured from its first order, so no order ever waits behind one
 * placed `groupMinutes` or more after it. At 0 every order is its own group: oldest first, no batches.
 */
export function prepOrder(
  orders: readonly PrepOrder[],
  groupMinutes: number,
): Map<string, OrderPrepDto> {
  const queue = orders
    .map((order): Ticket => ({
      id: order.id,
      at: Date.parse(order.createdAt),
      lines: order.lines,
      items: new Set(order.lines.map((line) => line.menuItemId)),
      categories: new Set(order.lines.flatMap((line) => line.category ?? [])),
    }))
    .sort((a, b) => a.at - b.at);

  const places = new Map<string, OrderPrepDto>();
  for (let start = 0; start < queue.length;) {
    const closes = queue[start]!.at + groupMinutes * MINUTE_MS;
    let end = start + 1;
    while (end < queue.length && queue[end]!.at < closes) end += 1;
    const line = lineUp(queue.slice(start, end));
    const batches = batchesOf(line);
    for (const { id } of line)
      places.set(id, { position: places.size, batch: batches.get(id) ?? null });
    start = end;
  }
  return places;
}

const overlaps = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  [...a].some((key) => b.has(key));

/** One group, oldest first, with alike orders moved next to each other. */
function lineUp(group: readonly Ticket[]): Ticket[] {
  const [first, ...left] = group;
  if (!first) return [];
  const line = [first];
  let last = first;
  while (left.length > 0) {
    let next = left.findIndex((ticket) => overlaps(ticket.items, last.items));
    if (next < 0) next = left.findIndex((ticket) => overlaps(ticket.categories, last.categories));
    last = left.splice(Math.max(next, 0), 1)[0]!;
    line.push(last);
  }
  return line;
}

/** Runs of neighbours that all share a dish, then, among the orders left over, runs that all share a category. */
function batchesOf(line: readonly Ticket[]): Map<string, Batch> {
  const batches = new Map<string, Batch>();
  for (const kind of ['ITEM', 'CATEGORY'] as const) {
    const keysOf = (ticket: Ticket) => (kind === 'ITEM' ? ticket.items : ticket.categories);
    for (let start = 0; start < line.length;) {
      let shared = batches.has(line[start]!.id) ? [] : [...keysOf(line[start]!)];
      let end = start + 1;
      for (; end < line.length && !batches.has(line[end]!.id); end += 1) {
        const still = shared.filter((key) => keysOf(line[end]!).has(key));
        if (still.length === 0) break;
        shared = still;
      }
      if (end - start > 1) {
        const run = line.slice(start, end);
        const batch = largest(kind, shared, run);
        for (const { id } of run) batches.set(id, batch);
      }
      start = end;
    }
  }
  return batches;
}

/** The batch of the shared dish (or category) with the most units in the run; a tie goes to the first order's line. */
function largest(kind: Batch['kind'], shared: readonly string[], run: readonly Ticket[]): Batch {
  const lines = run.flatMap((ticket) => ticket.lines);
  return shared
    .map((key): Batch => {
      const alike = lines.filter((l) => (kind === 'ITEM' ? l.menuItemId : l.category) === key);
      return {
        kind,
        label: kind === 'ITEM' ? alike[0]!.name : key,
        quantity: alike.reduce((sum, l) => sum + l.quantity, 0),
      };
    })
    .reduce((best, batch) => (batch.quantity > best.quantity ? batch : best));
}
