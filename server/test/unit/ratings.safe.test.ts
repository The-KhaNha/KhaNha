// The shown scores (P7.5, domain/ratings.ts), how a reviewer is named to strangers, and the review schemas' bounds.
import { describe, expect, it } from 'vitest';
import { likedPercent, storeRating } from '../../src/domain/ratings';
import { listNotificationsSchema } from '../../src/schemas/notification.schema';
import {
  listManagedReviewsSchema,
  listPublicReviewsSchema,
  moderateReviewSchema,
  reportReviewSchema,
} from '../../src/schemas/review.schema';
import { reviewAuthor } from '../../src/utils/insightSerializers';

const S = { ratingMinCount: 5, ratingPriorMean: 4, ratingPriorWeight: 10 };

describe('storeRating', () => {
  it('shows nothing under ratingMinCount', () => {
    expect(storeRating(0, 0, S)).toBeNull();
    expect(storeRating(4, 20, S)).toBeNull();
  });

  it('leans towards the starting score: (C × m + Σ) / (C + n), one decimal', () => {
    // (40 + 21) / 15 = 4.066…
    expect(storeRating(5, 21, S)).toEqual({ value: 4.1, count: 5 });
    // Five fives: (40 + 25) / 15 = 4.33…, not 5.
    expect(storeRating(5, 25, S)).toEqual({ value: 4.3, count: 5 });
    // Many ratings outweigh the prior: (40 + 1000 × 2) / 1010 = 2.02.
    expect(storeRating(1000, 2000, S)).toEqual({ value: 2, count: 1000 });
  });

  it('with no weight shows the plain average', () => {
    expect(storeRating(5, 23, { ...S, ratingPriorWeight: 0 })).toEqual({ value: 4.6, count: 5 });
  });

  it('follows ratingMinCount', () => {
    expect(storeRating(1, 5, { ...S, ratingMinCount: 1 })).toEqual({ value: 4.1, count: 1 });
  });
});

describe('likedPercent', () => {
  it('shows nothing under ratingMinCount', () => {
    expect(likedPercent(4, 20, S)).toBeNull();
  });

  it('counts the thumbs up (5) against the thumbs down (1)', () => {
    expect(likedPercent(5, 25, S)).toBe(100);
    expect(likedPercent(5, 5, S)).toBe(0);
    // 4 up, 1 down: 4 × 5 + 1 = 21.
    expect(likedPercent(5, 21, S)).toBe(80);
    // 2 up of 3: 66.7 rounds to 67.
    expect(likedPercent(3, 11, { ...S, ratingMinCount: 3 })).toBe(67);
  });
});

describe('reviewAuthor', () => {
  it.each([
    ['Asha Kumari Sharma', false, 'Asha S.'],
    ['Ravi Kumar', false, 'Ravi K.'],
    ['Ravi', false, 'Ravi'],
    ['  Meera   Iyer  ', false, 'Meera I.'],
    ['Élodie Ünal', false, 'Élodie Ü.'],
    ['Deleted customer', true, 'A customer'],
    ['', false, 'A customer'],
    [null, false, 'A customer'],
  ])('%j → %s', (name, deleted, shown) => {
    expect(reviewAuthor(name, deleted)).toBe(shown);
  });

  it('never carries the last name', () => {
    expect(reviewAuthor('Asha Kumari Sharma', false)).not.toMatch(/Sharma|Kumari/);
  });
});

describe('review schemas', () => {
  const cursor = '2026-12-25T10:00:00.123456+00:00|00000000-0000-4000-8000-000000000001';

  it('take a nextCursor and refuse anything else', () => {
    expect(listPublicReviewsSchema.safeParse({ cursor }).success).toBe(true);
    expect(listPublicReviewsSchema.safeParse({}).success).toBe(true);
    expect(listPublicReviewsSchema.safeParse({ cursor: 'nope' }).success).toBe(false);
    expect(listPublicReviewsSchema.safeParse({ cursor: '2026-02-30T10:00:00Z|x' }).success).toBe(
      false,
    );
  });

  it('refuse a timestamp Postgres would not parse, in every list that takes the cursor', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const accepts = (timestamp: string) =>
      [listPublicReviewsSchema, listManagedReviewsSchema, listNotificationsSchema].map(
        (schema) => schema.safeParse({ cursor: `${timestamp}|${id}` }).success,
      );
    for (const good of ['00Z', '00+00:00', '00.123456+05:30', '00-12:00', '00+14:00']) {
      expect(accepts(`2026-12-26T10:00:${good}`), good).toEqual([true, true, true]);
    }
    for (const bad of [
      '2026-12-26T10:00:00+00:99',
      '2026-12-26T10:00:00+99:00',
      '2026-12-26T10:00:00..5Z',
      '2026-12-26T10:00.Z',
      '0000-01-01T10:00:00Z',
    ]) {
      expect(accepts(bad), bad).toEqual([false, false, false]);
    }
  });

  it('narrow a managed list by status', () => {
    expect(listManagedReviewsSchema.safeParse({ status: 'HIDDEN' }).success).toBe(true);
    expect(listManagedReviewsSchema.safeParse({ status: 'hidden' }).success).toBe(false);
  });

  it('need a reason of 1 to 200 characters', () => {
    expect(reportReviewSchema.safeParse({ reason: 'Rude' }).success).toBe(true);
    expect(reportReviewSchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(reportReviewSchema.safeParse({ reason: 'x'.repeat(201) }).success).toBe(false);
    expect(reportReviewSchema.safeParse({}).success).toBe(false);
  });

  it('moderate to PUBLISHED or HIDDEN only', () => {
    expect(moderateReviewSchema.safeParse({ status: 'HIDDEN', reason: 'x' }).success).toBe(true);
    expect(moderateReviewSchema.safeParse({ status: 'PUBLISHED', reason: 'x' }).success).toBe(true);
    expect(moderateReviewSchema.safeParse({ status: 'FLAGGED', reason: 'x' }).success).toBe(false);
    expect(moderateReviewSchema.safeParse({ status: 'HIDDEN' }).success).toBe(false);
  });
});
