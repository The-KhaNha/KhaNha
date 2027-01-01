import type { Position } from '../../lib/useGeolocation';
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

export type HomeSection =
  | { kind: 'mine'; stores: StoreSummary[] }
  | { kind: 'near'; stores: RankedStore[] }
  | ({ kind: 'area' } & AreaGroup);

const EARTH_RADIUS_KM = 6371;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The great-circle distance between two points (haversine). */
export function distanceKm(a: Position, b: Position): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "400 m" under a kilometre (to 100 m, never "0 m"), "1.3 km" above: indoor GPS is off by that much anyway. */
export function formatDistance(km: number): string {
  if (km < 0.95) return `${Math.max(100, Math.round(km * 10) * 100)} m`;
  return `${(Math.round(km * 10) / 10).toFixed(1)} km`;
}

export interface NearInput {
  position: Position;
  radiusKm: number;
  /** Percent, summing to 100 (site settings). */
  weights: { distance: number; rating: number; popularity: number };
}

export interface RankedStore extends StoreSummary {
  distanceKm: number;
}

/**
 * The stores with a location inside the radius, best first: open ones before closed and paused ones (those by when
 * they open), then by score, then by name so the order is stable. The score is `distance × (1 − d / radius) +
 * rating × (stars − 1) / 4 + popularity × bucket / 3` with the weights as fractions of 100; a store with no shown
 * rating scores the middle of its part, so a new café is not buried (D9).
 */
export function rankStores(
  stores: StoreSummary[],
  { position, radiusKm, weights }: NearInput,
): RankedStore[] {
  const score = (store: RankedStore) =>
    (weights.distance * (1 - store.distanceKm / radiusKm) +
      weights.rating * (store.rating ? (store.rating.value - 1) / 4 : 0.5) +
      weights.popularity * (store.popularity / 3)) /
    100;
  const opensAt = (store: StoreSummary) =>
    store.isOpen
      ? 0
      : store.nextChangeAt
        ? Date.parse(store.nextChangeAt)
        : Number.MAX_SAFE_INTEGER;
  return stores
    .flatMap((store) => {
      if (!store.location) return [];
      const d = distanceKm(position, store.location);
      return d <= radiusKm ? [{ ...store, distanceKm: d }] : [];
    })
    .map((store) => ({ store, score: score(store), opens: opensAt(store) }))
    .sort(
      (a, b) =>
        Number(b.store.isOpen) - Number(a.store.isOpen) ||
        a.opens - b.opens ||
        b.score - a.score ||
        a.store.name.localeCompare(b.store.name),
    )
    .map(({ store }) => store);
}

/** The line under a Near you card: how far, and "Popular near you" for the top third (D11). */
export const reasonLine = (store: RankedStore): string =>
  `${store.popularity === 3 ? 'Popular near you · ' : ''}${formatDistance(store.distanceKm)} away`;

/**
 * The home page's sections in order, no store in two: My restaurants (the order of `favouriteIds`, open ones first; an
 * id the public list does not hold is left out), then Near you when there is a position (ranked, inside the radius),
 * then the rest by area.
 */
export function homeSections(
  stores: StoreSummary[],
  favouriteIds: string[],
  near?: NearInput,
): HomeSection[] {
  const byId = new Map(stores.map((store) => [store.id, store]));
  const mine = [...new Set(favouriteIds)]
    .flatMap((id) => byId.get(id) ?? [])
    .sort((a, b) => Number(b.isOpen) - Number(a.isOpen));
  const taken = new Set(mine.map((store) => store.id));
  const nearby = near
    ? rankStores(
        stores.filter((store) => !taken.has(store.id)),
        near,
      )
    : [];
  for (const store of nearby) taken.add(store.id);
  return [
    ...(mine.length ? [{ kind: 'mine' as const, stores: mine }] : []),
    ...(nearby.length ? [{ kind: 'near' as const, stores: nearby }] : []),
    ...groupByArea(stores.filter((store) => !taken.has(store.id))).map((group) => ({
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
  // The string the filter matches: lower-casing a character alone can differ (a Greek final sigma).
  const folded = foldText(text);
  // For each folded character, where its source character starts: folding can shorten or lengthen a string.
  const from: number[] = [];
  let at = 0;
  for (const char of text) {
    const { length } = foldText(char);
    for (let i = 0; i < length; i++) from.push(at);
    at += char.length;
  }
  const found: Range[] = [];
  for (const word of words) {
    for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + word.length)) {
      let end = i + word.length;
      // A match ending inside what one character folded to covers that whole character.
      while (end < from.length && from[end] === from[end - 1]) end++;
      found.push([from[i]!, from[end] ?? text.length]);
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
