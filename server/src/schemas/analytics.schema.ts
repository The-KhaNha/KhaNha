import { z } from 'zod';
import { daysInRange } from '../domain/analytics';
import { date } from './storeHours.schema';

/** The longest range one analytics read covers, both ends counted: a year and a month to compare against. */
export const ANALYTICS_MAX_RANGE_DAYS = 400;
/** Most dishes the best- or worst-sellers list returns. */
export const ANALYTICS_ITEMS_LIMIT = 20;

// `from` and `to`, both required (YYYY-MM-DD); every analytics query is strict, so an unknown key is a 400.
const RANGE = { from: date, to: date };

/** `from` not after `to`, and at most ANALYTICS_MAX_RANGE_DAYS from one to the other, both counted. */
function checkRange(q: { from: string; to: string }, ctx: z.RefinementCtx): void {
  if (q.from > q.to)
    ctx.addIssue({
      code: 'custom',
      message: 'The start date is after the end date.',
      path: ['to'],
    });
  else if (daysInRange(q.from, q.to) > ANALYTICS_MAX_RANGE_DAYS)
    ctx.addIssue({
      code: 'custom',
      message: `Choose at most ${ANALYTICS_MAX_RANGE_DAYS} days.`,
      path: ['to'],
    });
}

export const analyticsRangeQuerySchema = z.object(RANGE).strict().superRefine(checkRange);
export const analyticsSummaryQuerySchema = z
  .object({
    ...RANGE,
    granularity: z.enum(['day', 'month'], 'Granularity is day or month.').default('day'),
  })
  .strict()
  .superRefine(checkRange);
export const analyticsItemsQuerySchema = z
  .object({ ...RANGE, sort: z.enum(['top', 'bottom'], 'Sort is top or bottom.').default('top') })
  .strict()
  .superRefine(checkRange);

export type AnalyticsRangeQuery = z.infer<typeof analyticsRangeQuerySchema>;
export type AnalyticsSummaryQuery = z.infer<typeof analyticsSummaryQuerySchema>;
export type AnalyticsItemsQuery = z.infer<typeof analyticsItemsQuerySchema>;
