import type { StoreSummary } from '../../types/api';

export interface AreaGroup {
  area: string | null;
  stores: StoreSummary[];
}

/** Groups by `area` in the order the server sent them; stores without an area go last, under no heading. */
export function groupByArea(stores: StoreSummary[]): AreaGroup[] {
  const groups = new Map<string | null, StoreSummary[]>();
  for (const store of stores) groups.set(store.area, [...(groups.get(store.area) ?? []), store]);
  const named = [...groups].filter(([area]) => area !== null);
  const unnamed = groups.get(null);
  return [
    ...named.map(([area, list]) => ({ area, stores: list })),
    ...(unnamed ? [{ area: null, stores: unnamed }] : []),
  ];
}

export type HomeSection = { kind: 'mine'; stores: StoreSummary[] } | ({ kind: 'area' } & AreaGroup);

/**
 * The home page's sections in order, no store in two: My restaurants (the order of `favouriteIds`, open ones first; an
 * id the public list does not hold is left out), then the rest by area.
 */
export function homeSections(stores: StoreSummary[], favouriteIds: string[]): HomeSection[] {
  const byId = new Map(stores.map((store) => [store.id, store]));
  const mine = [...new Set(favouriteIds)]
    .flatMap((id) => byId.get(id) ?? [])
    .sort((a, b) => Number(b.isOpen) - Number(a.isOpen));
  const kept = new Set(mine.map((store) => store.id));
  return [
    ...(mine.length ? [{ kind: 'mine' as const, stores: mine }] : []),
    ...groupByArea(stores.filter((store) => !kept.has(store.id))).map((group) => ({
      kind: 'area' as const,
      ...group,
    })),
  ];
}

/**
 * Whether the cart holds items of another store than `storeId`. An empty cart belongs to no one. A menu's limits and
 * stock are applied to the cart only when this is false, and adding asks for confirmation when it is true.
 */
export function cartHoldsOtherStore(
  cart: { lines: unknown[]; storeId: string | null },
  storeId: string,
): boolean {
  return cart.lines.length > 0 && cart.storeId !== storeId;
}

/** Lower case with accents stripped, so "cafe" finds "Café". Only the Latin accents: Hindi vowel signs stay. */
export const foldText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** A stretch of a string, as `slice` takes it. */
export type Range = [start: number, end: number];

/** Where `words` (folded) occur in `text`, as ranges of the original string, in order and never overlapping. */
function matchRanges(text: string, words: string[]): Range[] {
  let folded = '';
  // For each folded character, where its source character starts: folding can shorten a string.
  const from: number[] = [];
  let at = 0;
  for (const char of text) {
    const plain = foldText(char);
    folded += plain;
    for (let i = 0; i < plain.length; i++) from.push(at);
    at += char.length;
  }
  const found: Range[] = [];
  for (const word of words) {
    for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + word.length)) {
      found.push([from[i]!, from[i + word.length] ?? text.length]);
    }
  }
  const merged: Range[] = [];
  for (const [start, end] of found.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export interface StoreMatch {
  store: StoreSummary;
  highlight: { name: Range[]; area: Range[] };
}

/**
 * The stores with every word of `query` in the name, brand, area or a cuisine label (`tagLabels`: id to label), in the
 * list's order, with what to highlight.
 */
export function searchStores(
  stores: StoreSummary[],
  query: string,
  tagLabels: ReadonlyMap<string, string>,
): StoreMatch[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return stores
    .filter((store) => {
      const fields = [
        store.name,
        store.brand.name,
        store.area ?? '',
        ...store.tags.map((id) => tagLabels.get(id) ?? ''),
      ].map(foldText);
      return words.every((word) => fields.some((field) => field.includes(word)));
    })
    .map((store) => ({
      store,
      highlight: {
        name: matchRanges(store.name, words),
        area: matchRanges(store.area ?? '', words),
      },
    }));
}
