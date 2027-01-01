// P12: the popularity bucket's properties and the public location's rounding (domain/discovery.ts).
import { describe, expect, it } from 'vitest';
import {
  POPULARITY_FLOOR,
  popularityBuckets,
  publicLocation,
  STORE_TAG_IDS,
  STORE_TAGS,
} from '../../src/domain/discovery';

const buckets = (counts: Record<string, number>) =>
  Object.fromEntries(popularityBuckets(new Map(Object.entries(counts))));

describe('popularityBuckets', () => {
  it('gives 0 below the floor and 1 to a store alone at it', () => {
    expect(buckets({ a: POPULARITY_FLOOR - 1, b: 0 })).toEqual({ a: 0, b: 0 });
    expect(buckets({ a: POPULARITY_FLOOR, b: 3 })).toEqual({ a: 1, b: 0 });
  });

  it('splits the stores at or above the floor into thirds', () => {
    const counts = { a: 10, b: 20, c: 30, d: 40, e: 50, f: 60 };
    expect(buckets(counts)).toEqual({ a: 1, b: 1, c: 2, d: 2, e: 3, f: 3 });
  });

  it('lets ties share a bucket', () => {
    expect(buckets({ a: 30, b: 30, c: 30 })).toEqual({ a: 1, b: 1, c: 1 });
    expect(buckets({ a: 10, b: 50, c: 50 })).toEqual({ a: 1, b: 2, c: 2 });
  });

  it('never gives a higher count a lower bucket, over many random lists', () => {
    for (let run = 0; run < 200; run += 1) {
      const counts = Object.fromEntries(
        Array.from({ length: 1 + (run % 17) }, (_, i) => [`s${i}`, Math.floor(Math.random() * 80)]),
      );
      const out = buckets(counts);
      const ids = Object.keys(counts);
      for (const x of ids)
        for (const y of ids)
          if (counts[x]! > counts[y]!) expect(out[x]).toBeGreaterThanOrEqual(out[y]!);
    }
  });
});

describe('publicLocation', () => {
  it('rounds to four decimals and keeps a missing location null', () => {
    expect(publicLocation(12.971234, 77.594566)).toEqual({ lat: 12.9712, lng: 77.5946 });
    expect(publicLocation(null, null)).toBeNull();
  });
});

describe('STORE_TAGS', () => {
  it('has unique ids, each a slug', () => {
    expect(new Set(STORE_TAG_IDS).size).toBe(STORE_TAGS.length);
    for (const id of STORE_TAG_IDS) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });
});
