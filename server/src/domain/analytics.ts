// Reading the analytics rollups over a range (P7.1): the days in a range, a missing day as zeros, months summed from
// days. Pure, so the rules in docs/ANALYTICS.md "Reading a range" are tested without a database.

/**
 * A store's figures as `analytics_store_daily` holds them for one day. A sum of days holds null where days cannot be
 * added: an average whose count has no column, a percentile, a count of different people.
 */
export interface Figures {
  orders_paid: number;
  orders_collected: number;
  orders_expired: number;
  orders_cancelled: number;
  orders_rejected: number;
  gross_sales_paise: number;
  refunds_paise: number;
  net_sales_paise: number;
  commission_paise: number;
  avg_accept_seconds: number | null;
  avg_prep_minutes: number | null;
  p90_prep_minutes: number | null;
  sla_breaches: number;
  unique_customers: number | null;
  new_customers: number;
  rating_count: number;
  rating_sum: number;
}

export interface DayFigures extends Figures {
  business_date: string;
}

/** The figures that add up across days and branches. */
const ADDITIVE = [
  'orders_paid',
  'orders_collected',
  'orders_expired',
  'orders_cancelled',
  'orders_rejected',
  'gross_sales_paise',
  'refunds_paise',
  'net_sales_paise',
  'commission_paise',
  'sla_breaches',
  'new_customers',
  'rating_count',
  'rating_sum',
] as const satisfies readonly (keyof Figures)[];

/** A day with no row: nothing sold, nothing to average. */
export function zeroDay(businessDate: string): DayFigures {
  return {
    business_date: businessDate,
    ...sumFigures([]),
    unique_customers: 0,
  };
}

/**
 * The sum of `parts` (days, or branches): counts and paise add; an average, a percentile and the different customers
 * are null, since the rollup keeps no count to weigh them by (averaging the averages would mislead).
 */
export function sumFigures(parts: readonly Figures[]): Figures {
  const sum = Object.fromEntries(
    ADDITIVE.map((key) => [key, parts.reduce((total, part) => total + part[key], 0)]),
  ) as Record<(typeof ADDITIVE)[number], number>;
  return {
    ...sum,
    avg_accept_seconds: null,
    avg_prep_minutes: null,
    p90_prep_minutes: null,
    unique_customers: null,
  };
}

/** A published rating's average: sum over count; null with no rating. */
export const ratingOf = (figures: Pick<Figures, 'rating_sum' | 'rating_count'>): number | null =>
  figures.rating_count > 0 ? figures.rating_sum / figures.rating_count : null;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const dayNumber = (isoDate: string) => Date.parse(`${isoDate}T00:00:00Z`) / MS_PER_DAY;

/** How many days from `from` to `to`, both counted (validated YYYY-MM-DD dates, `from` not after `to`). */
export const daysInRange = (from: string, to: string): number =>
  dayNumber(to) - dayNumber(from) + 1;

/** Every date from `from` to `to`, both included, as YYYY-MM-DD. */
export function datesBetween(from: string, to: string): string[] {
  const start = dayNumber(from);
  return Array.from({ length: daysInRange(from, to) }, (_, i) =>
    new Date((start + i) * MS_PER_DAY).toISOString().slice(0, 10),
  );
}

/** One entry per date of the range, in order: the row for that date, else `zero(date)`. */
export function fillDays<Row>(
  from: string,
  to: string,
  rows: readonly Row[],
  dateOf: (row: Row) => string,
  zero: (isoDate: string) => Row,
): Row[] {
  const byDate = new Map(rows.map((row) => [dateOf(row), row]));
  return datesBetween(from, to).map((isoDate) => byDate.get(isoDate) ?? zero(isoDate));
}

/** Consecutive days grouped by calendar month (YYYY-MM), each the sum of its days in the range. */
export function sumByMonth(days: readonly DayFigures[]): { period: string; figures: Figures }[] {
  const months = new Map<string, DayFigures[]>();
  for (const day of days) {
    const month = day.business_date.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), day]);
  }
  return [...months].map(([period, monthDays]) => ({ period, figures: sumFigures(monthDays) }));
}
