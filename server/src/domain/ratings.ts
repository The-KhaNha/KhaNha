// The scores customers see (P7.5), from rating_aggregates' count and sum of PUBLISHED ratings. Nothing is shown under
// ratingMinCount ratings, so one early review does not make or break a café; the café's stars are pulled towards
// ratingPriorMean as if it had ratingPriorWeight more ratings of that value: (C × m + Σ) / (C + n).

export interface RatingSettings {
  ratingMinCount: number;
  ratingPriorMean: number;
  ratingPriorWeight: number;
}

/** A café's stars to one decimal, and how many ratings they come from; null under ratingMinCount. */
export function storeRating(
  count: number,
  sum: number,
  s: RatingSettings,
): { value: number; count: number } | null {
  if (count < s.ratingMinCount) return null;
  const value = (s.ratingPriorWeight * s.ratingPriorMean + sum) / (s.ratingPriorWeight + count);
  return { value: Math.round(value * 10) / 10, count };
}

/** The share of a dish's thumbs that are up, 0–100; null under ratingMinCount. A thumb is stored as 5 (up) or 1. */
export function likedPercent(count: number, sum: number, s: RatingSettings): number | null {
  if (count < s.ratingMinCount) return null;
  const liked = (sum - count) / 4;
  return Math.round((100 * liked) / count);
}
