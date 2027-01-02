import { Readable } from 'node:stream';
import { currentStore, currentUser } from '../middleware/auth';
import type {
  AnalyticsItemsQuery,
  AnalyticsRangeQuery,
  AnalyticsSummaryQuery,
} from '../schemas/analytics.schema';
import * as analyticsService from '../services/analytics.service';
import type { QueryHandler } from '../types/http';
import { csvLine } from '../utils/csv';
import { ANALYTICS_CSV_HEADER, toAnalyticsCsvCells } from '../utils/insightSerializers';

// A store's takings are for its managers' eyes only: never kept by a browser or a shared cache.
const PRIVATE = 'private, no-store';

/** GET /api/stores/:storeId/analytics/summary, after requireStore('analytics.store'). */
export const getSummary: QueryHandler<AnalyticsSummaryQuery> = async (req, res) => {
  const summary = await analyticsService.getSummary(currentStore(req).id, req.query);
  res.set('Cache-Control', PRIVATE).json(summary);
};

/** GET /api/stores/:storeId/analytics/items: the best (or worst) sellers of the range. */
export const getItems: QueryHandler<AnalyticsItemsQuery> = async (req, res) => {
  const { from, to, sort } = req.query;
  const items = await analyticsService.getItems(currentStore(req).id, req.query);
  res.set('Cache-Control', PRIVATE).json({ from, to, sort, items });
};

/** GET /api/stores/:storeId/analytics/hours: the 24 clock hours of the range. */
export const getHours: QueryHandler<AnalyticsRangeQuery> = async (req, res) => {
  const { from, to } = req.query;
  const hours = await analyticsService.getHours(currentStore(req).id, req.query);
  res.set('Cache-Control', PRIVATE).json({ from, to, hours });
};

/** GET /api/stores/:storeId/analytics/payouts: the store's payable by day, and its balance now. */
export const getPayouts: QueryHandler<AnalyticsRangeQuery> = async (req, res) => {
  const payouts = await analyticsService.getPayouts(currentStore(req).id, req.query);
  res.set('Cache-Control', PRIVATE).json(payouts);
};

/** GET /api/stores/:storeId/analytics/export.csv: the summary's days as a file, written line by line. */
export const exportCsv: QueryHandler<AnalyticsRangeQuery> = async (req, res) => {
  const { from, to } = req.query;
  const { slug, days } = await analyticsService.getExport(currentStore(req).id, req.query);
  res.status(200).set({
    'Content-Type': 'text/csv; charset=utf-8',
    // A slug is lower-case letters, digits and dashes, and the dates are validated: nothing to quote in the name.
    'Content-Disposition': `attachment; filename="${slug}-${from}-${to}.csv"`,
    'Cache-Control': PRIVATE,
  });
  // A text/csv download whose every cell went through csvCell, streamed a line at a time.
  function* lines() {
    yield csvLine(ANALYTICS_CSV_HEADER);
    for (const day of days) yield csvLine(toAnalyticsCsvCells(day));
  }
  Readable.from(lines()).pipe(res);
};

/** GET /api/brands/:brandId/analytics/summary: the owner's branches side by side, and their total. */
export const getBrandSummary: QueryHandler<AnalyticsRangeQuery> = async (req, res) => {
  const summary = await analyticsService.getBrandSummary(
    String(req.params.brandId),
    currentUser(req),
    req.query,
  );
  res.set('Cache-Control', PRIVATE).json(summary);
};
