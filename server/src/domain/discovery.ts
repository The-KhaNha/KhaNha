// What the home page searches and ranks on the device (P12, plans/P12_DISCOVERY.md). Pure: no I/O.

/**
 * The cuisine tags a store may carry, at most STORE_TAGS_MAX (stores_tags_count). A fixed list: the same word on every
 * card, nothing to moderate, one list for P14 to translate. The ids are stored; the labels reach the client through
 * `/api/config`, so a label can change without touching a row. Append only: a removed id orphans stored tags.
 */
export const STORE_TAGS = [
  { id: 'south-indian', label: 'South Indian' },
  { id: 'north-indian', label: 'North Indian' },
  { id: 'chinese', label: 'Chinese' },
  { id: 'street-food', label: 'Street food' },
  { id: 'snacks', label: 'Snacks' },
  { id: 'thali', label: 'Thali' },
  { id: 'biryani', label: 'Biryani' },
  { id: 'rolls', label: 'Rolls' },
  { id: 'momos', label: 'Momos' },
  { id: 'pizza', label: 'Pizza' },
  { id: 'burgers', label: 'Burgers' },
  { id: 'sandwiches', label: 'Sandwiches' },
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'healthy', label: 'Healthy' },
  { id: 'cafe', label: 'Cafe' },
  { id: 'coffee', label: 'Coffee' },
  { id: 'tea', label: 'Tea' },
  { id: 'juices', label: 'Juices and shakes' },
  { id: 'bakery', label: 'Bakery' },
  { id: 'desserts', label: 'Desserts' },
  { id: 'ice-cream', label: 'Ice cream' },
] as const;

export type StoreTag = (typeof STORE_TAGS)[number]['id'];
export const STORE_TAG_IDS = STORE_TAGS.map((tag) => tag.id) as [StoreTag, ...StoreTag[]];
export const STORE_TAGS_MAX = 3;

/** The popularity window in days and the collected orders below which a store is bucket 0. */
export const POPULARITY_DAYS = 7;
export const POPULARITY_FLOOR = 10;

/** A location as the public list shows it: four decimals, about 11 m, from the five stored. */
export function publicLocation(
  latitude: number | null,
  longitude: number | null,
): { lat: number; lng: number } | null {
  if (latitude === null || longitude === null) return null;
  const round = (value: number) => Math.round(value * 1e4) / 1e4;
  return { lat: round(Number(latitude)), lng: round(Number(longitude)) };
}

export type PopularityBucket = 0 | 1 | 2 | 3;

/**
 * Each store's 0–3 rank among the listed stores: 0 under POPULARITY_FLOOR collected orders; the rest 1, 2 or 3 by the
 * third of them they sit in, counted by how many have fewer orders. Equal counts share a bucket, a higher count never
 * gets a lower one, and a store alone above the floor is 1.
 */
export function popularityBuckets(
  counts: ReadonlyMap<string, number>,
): Map<string, PopularityBucket> {
  const ranked = [...counts.values()].filter((n) => n >= POPULARITY_FLOOR).sort((a, b) => a - b);
  const buckets = new Map<string, PopularityBucket>();
  for (const [id, n] of counts) {
    if (n < POPULARITY_FLOOR) buckets.set(id, 0);
    else {
      const fewer = ranked.indexOf(n);
      buckets.set(id, Math.min(3, Math.floor((3 * fewer) / ranked.length) + 1) as PopularityBucket);
    }
  }
  return buckets;
}
