// The analytics read API (P7.1): a store's rollups and payable over a date range, and a brand's branches side by side.
// Never cached: every answer is private to the store's managers (docs/ANALYTICS.md "Reading a range").
import {
  fillDays,
  sumByMonth,
  sumFigures,
  zeroDay,
  type DayFigures,
  type Figures,
} from '../domain/analytics';
import {
  ANALYTICS_ITEMS_LIMIT,
  type AnalyticsItemsQuery,
  type AnalyticsRangeQuery,
  type AnalyticsSummaryQuery,
} from '../schemas/analytics.schema';
import type { AuthUser } from '../types/auth';
import type {
  AnalyticsBrandSummaryDto,
  AnalyticsHourDto,
  AnalyticsItemDto,
  AnalyticsPayoutsDto,
  AnalyticsSummaryDto,
} from '../types/api';
import { toAnalyticsFiguresDto } from '../utils/insightSerializers';
import { readAll, supabaseAdmin } from '../utils/supabase';
import { assertOwnsBrand } from './brand.service';
import { getStoreById } from './store.service';

const DAY_COLUMNS =
  'business_date, orders_paid, orders_collected, orders_expired, orders_cancelled, orders_rejected, gross_sales_paise, refunds_paise, net_sales_paise, commission_paise, avg_accept_seconds, avg_prep_minutes, p90_prep_minutes, sla_breaches, unique_customers, new_customers, rating_count, rating_sum';

/** Every day of the range at the store, in order, a day without a row as zeros (at most 400 rows, one index range). */
async function storeDays(
  storeId: string,
  { from, to }: AnalyticsRangeQuery,
): Promise<DayFigures[]> {
  const { data } = await supabaseAdmin
    .from('analytics_store_daily')
    .select(DAY_COLUMNS)
    .eq('store_id', storeId)
    .gte('business_date', from)
    .lte('business_date', to)
    .order('business_date')
    .throwOnError();
  return fillDays(from, to, data, (day) => day.business_date, zeroDay);
}

export async function getSummary(
  storeId: string,
  query: AnalyticsSummaryQuery,
): Promise<AnalyticsSummaryDto> {
  const days = await storeDays(storeId, query);
  const rows =
    query.granularity === 'month'
      ? sumByMonth(days)
      : days.map((day) => ({ period: day.business_date, figures: day }));
  return {
    from: query.from,
    to: query.to,
    granularity: query.granularity,
    rows: rows.map(({ period, figures }) => ({ period, ...toAnalyticsFiguresDto(figures) })),
    totals: toAnalyticsFiguresDto(sumFigures(days)),
  };
}

export async function getItems(
  storeId: string,
  { from, to, sort }: AnalyticsItemsQuery,
): Promise<AnalyticsItemDto[]> {
  const { data } = await supabaseAdmin
    .rpc('analytics_store_items', {
      p_store_id: storeId,
      p_from: from,
      p_to: to,
      p_bottom: sort === 'bottom',
      p_limit: ANALYTICS_ITEMS_LIMIT,
    })
    .throwOnError();
  return data.map((row) => ({
    menuItemId: row.menu_item_id,
    name: row.name,
    qtySold: row.qty_sold,
    grossSalesPaise: row.gross_sales_paise,
    qtyRefunded: row.qty_refunded,
  }));
}

export async function getHours(
  storeId: string,
  { from, to }: AnalyticsRangeQuery,
): Promise<AnalyticsHourDto[]> {
  const { data } = await supabaseAdmin
    .rpc('analytics_store_hours', { p_store_id: storeId, p_from: from, p_to: to })
    .throwOnError();
  // The generated type misses that an hour with no preparation time is null.
  return data.map((row) => ({
    hour: row.hour,
    orders: row.orders,
    avgPrepMinutes: (row.avg_prep_minutes as number | null) ?? null,
  }));
}

export async function getPayouts(
  storeId: string,
  { from, to }: AnalyticsRangeQuery,
): Promise<AnalyticsPayoutsDto> {
  const [{ data: days }, { data: balance }] = await Promise.all([
    supabaseAdmin
      .rpc('analytics_store_payouts', { p_store_id: storeId, p_from: from, p_to: to })
      .throwOnError(),
    supabaseAdmin.rpc('analytics_vendor_balance', { p_store_id: storeId }).throwOnError(),
  ]);
  const filled = fillDays(
    from,
    to,
    days.map((day) => ({
      date: day.business_date,
      creditedPaise: day.credited_paise,
      debitedPaise: day.debited_paise,
    })),
    (day) => day.date,
    (date) => ({ date, creditedPaise: 0, debitedPaise: 0 }),
  );
  return { from, to, balancePaise: balance, days: filled };
}

/** The days for the CSV export, and the store's slug for its file name. */
export async function getExport(
  storeId: string,
  query: AnalyticsRangeQuery,
): Promise<{ slug: string; days: DayFigures[] }> {
  const [store, days] = await Promise.all([getStoreById(storeId), storeDays(storeId, query)]);
  return { slug: store.slug, days };
}

/** Each branch of a brand the caller owns, and their sum; anyone else gets the 404 of a brand they cannot see. */
export async function getBrandSummary(
  brandId: string,
  user: Pick<AuthUser, 'ownedBrandIds'>,
  { from, to }: AnalyticsRangeQuery,
): Promise<AnalyticsBrandSummaryDto> {
  assertOwnsBrand(brandId, user);
  // Every branch, past the Data API's row cap: the total is their sum.
  const data = await readAll((first, last) =>
    supabaseAdmin
      .rpc('analytics_brand_summary', { p_brand_id: brandId.toLowerCase(), p_from: from, p_to: to })
      .range(first, last)
      .throwOnError(),
  );
  const branches = data.map(({ store_id, name, slug, ...sums }) => ({
    storeId: store_id,
    name,
    slug,
    figures: { ...sums, ...NOT_SUMMED } satisfies Figures,
  }));
  return {
    from,
    to,
    branches: branches.map(({ figures, ...branch }) => ({
      ...branch,
      ...toAnalyticsFiguresDto(figures),
    })),
    total: toAnalyticsFiguresDto(sumFigures(branches.map((branch) => branch.figures))),
  };
}

/** What a branch's range sum cannot hold, as in sumFigures. */
const NOT_SUMMED = {
  avg_accept_seconds: null,
  avg_prep_minutes: null,
  p90_prep_minutes: null,
  unique_customers: null,
};
