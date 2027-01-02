// The analytics read rules with no database (P7.1, P7 PR 07): days filled with zeros, months summed from days, what a
// sum of days cannot hold, the range bounds, and the CSV a spreadsheet opens safely.
import { describe, expect, it } from 'vitest';
import {
  datesBetween,
  daysInRange,
  fillDays,
  ratingOf,
  sumByMonth,
  sumFigures,
  zeroDay,
  type DayFigures,
} from '../../src/domain/analytics';
import {
  ANALYTICS_MAX_RANGE_DAYS,
  analyticsItemsQuerySchema,
  analyticsRangeQuerySchema,
  analyticsSummaryQuerySchema,
} from '../../src/schemas/analytics.schema';
import { csvCell, csvLine } from '../../src/utils/csv';
import { paiseToRupeeText } from '../../src/utils/money';
import {
  ANALYTICS_CSV_HEADER,
  toAnalyticsCsvCells,
  toAnalyticsFiguresDto,
} from '../../src/utils/insightSerializers';

const day = (businessDate: string, over: Partial<DayFigures> = {}): DayFigures => ({
  ...zeroDay(businessDate),
  orders_paid: 4,
  orders_collected: 3,
  orders_cancelled: 1,
  gross_sales_paise: 40_050,
  refunds_paise: 1_000,
  net_sales_paise: 39_050,
  commission_paise: 1_953,
  avg_accept_seconds: 40,
  avg_prep_minutes: 8.5,
  p90_prep_minutes: 12,
  sla_breaches: 1,
  unique_customers: 3,
  new_customers: 2,
  rating_count: 2,
  rating_sum: 9,
  ...over,
});

describe('the days of a range', () => {
  it('counts both ends, across a month end and a leap day', () => {
    expect(daysInRange('2026-12-01', '2026-12-01')).toBe(1);
    expect(daysInRange('2028-02-27', '2028-03-01')).toBe(4);
    expect(datesBetween('2028-02-27', '2028-03-01')).toEqual([
      '2028-02-27',
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
  });

  it('fills a day without a row with zeros, in order, and keeps the rows it has', () => {
    const rows = [day('2026-12-03'), day('2026-12-01')];
    const filled = fillDays('2026-12-01', '2026-12-04', rows, (d) => d.business_date, zeroDay);
    expect(filled.map((d) => [d.business_date, d.orders_paid])).toEqual([
      ['2026-12-01', 4],
      ['2026-12-02', 0],
      ['2026-12-03', 4],
      ['2026-12-04', 0],
    ]);
    // A zero day has nothing to average: no average, but zero customers.
    expect(filled[1]).toMatchObject({
      avg_prep_minutes: null,
      avg_accept_seconds: null,
      unique_customers: 0,
      gross_sales_paise: 0,
    });
  });
});

describe('summing days', () => {
  it('adds counts and paise, and leaves null what days cannot add up', () => {
    const total = sumFigures([
      day('2026-12-01'),
      day('2026-12-02', { avg_prep_minutes: 20, gross_sales_paise: 5 }),
    ]);
    expect(total).toEqual({
      orders_paid: 8,
      orders_collected: 6,
      orders_expired: 0,
      orders_cancelled: 2,
      orders_rejected: 0,
      gross_sales_paise: 40_055,
      refunds_paise: 2_000,
      net_sales_paise: 78_100,
      commission_paise: 3_906,
      // Averaging 8.5 and 20 would weigh a quiet day like a busy one; the rollup keeps no count to weigh by.
      avg_accept_seconds: null,
      avg_prep_minutes: null,
      p90_prep_minutes: null,
      sla_breaches: 2,
      // The same person on two days is one customer, not two.
      unique_customers: null,
      new_customers: 4,
      rating_count: 4,
      rating_sum: 18,
    });
  });

  it('sums nothing to zeros', () => {
    expect(sumFigures([])).toMatchObject({ orders_paid: 0, net_sales_paise: 0, rating_count: 0 });
  });

  it('a rating is the sum over the count, of the whole span, not an average of averages', () => {
    const total = sumFigures([
      day('2026-12-01', { rating_count: 1, rating_sum: 5 }),
      day('2026-12-02', { rating_count: 3, rating_sum: 6 }),
    ]);
    expect(ratingOf(total)).toBe(11 / 4);
    expect(ratingOf(zeroDay('2026-12-01'))).toBeNull();
    expect(toAnalyticsFiguresDto(total).rating).toBe(2.75);
  });

  it('groups days by calendar month, each month only its days in the range', () => {
    const days = fillDays(
      '2026-11-29',
      '2026-12-02',
      [day('2026-11-29'), day('2026-11-30'), day('2026-12-02')],
      (d) => d.business_date,
      zeroDay,
    );
    const months = sumByMonth(days);
    expect(
      months.map((m) => [m.period, m.figures.orders_paid, m.figures.avg_prep_minutes]),
    ).toEqual([
      ['2026-11', 8, null],
      ['2026-12', 4, null],
    ]);
    // The months add up to the range's total.
    expect(sumFigures(months.map((m) => m.figures))).toEqual(sumFigures(days));
  });
});

describe('the analytics query', () => {
  const parse = (query: Record<string, unknown>) => analyticsRangeQuerySchema.safeParse(query);
  const message = (query: Record<string, unknown>) =>
    parse(query).error?.issues[0]?.message ?? 'accepted';

  it('takes a range of one day up to the longest', () => {
    expect(parse({ from: '2026-12-01', to: '2026-12-01' }).success).toBe(true);
    // 2026-01-01 to 2027-02-04 is 400 days, both counted.
    expect(daysInRange('2026-01-01', '2027-02-04')).toBe(ANALYTICS_MAX_RANGE_DAYS);
    expect(parse({ from: '2026-01-01', to: '2027-02-04' }).success).toBe(true);
  });

  it('refuses a start after the end, a range one day too long, and a missing or impossible date', () => {
    expect(message({ from: '2026-12-02', to: '2026-12-01' })).toBe(
      'The start date is after the end date.',
    );
    expect(message({ from: '2026-01-01', to: '2027-02-05' })).toBe('Choose at most 400 days.');
    expect(parse({ from: '2026-12-01' }).success).toBe(false);
    expect(parse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(false);
    // Year 0000 parses in JavaScript but has no Postgres date: a 400 here, not the cast's 500.
    expect(parse({ from: '0000-01-01', to: '0000-01-02' }).success).toBe(false);
    expect(parse({ from: ['2026-12-01', '2026-12-02'], to: '2026-12-03' }).success).toBe(false);
  });

  it('refuses a key it does not know', () => {
    expect(parse({ from: '2026-12-01', to: '2026-12-02', store: 'x' }).success).toBe(false);
    expect(
      analyticsSummaryQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-02', sort: 'top' })
        .success,
    ).toBe(false);
  });

  it('defaults the granularity to day and the sort to top, and refuses anything else', () => {
    const range = { from: '2026-12-01', to: '2026-12-02' };
    expect(analyticsSummaryQuerySchema.parse(range).granularity).toBe('day');
    expect(analyticsItemsQuerySchema.parse(range).sort).toBe('top');
    expect(analyticsSummaryQuerySchema.safeParse({ ...range, granularity: 'week' }).success).toBe(
      false,
    );
    expect(analyticsItemsQuerySchema.safeParse({ ...range, sort: 'worst' }).success).toBe(false);
  });
});

describe('the CSV', () => {
  it.each([
    ['plain text', 'Masala dosa', 'Masala dosa'],
    ['a comma', 'Tea, large', '"Tea, large"'],
    ['a quote', 'The "big" one', '"The ""big"" one"'],
    ['a line break', 'two\nlines', '"two\nlines"'],
    ['a leading =', '=1+1', "'=1+1"],
    ['a leading +', '+91', "'+91"],
    ['a leading -', '-2+3', "'-2+3"],
    ['a leading @', '@SUM(A1)', "'@SUM(A1)"],
    ['a leading tab', '\tx', "'\tx"],
    ['a leading CR', '\rx', `"'\rx"`],
    ['a formula with a comma and quotes', '=SUM(A1),"x"', `"'=SUM(A1),""x"""`],
  ])('escapes %s', (_label, value, cell) => {
    expect(csvCell(value)).toBe(cell);
  });

  it('writes numbers as they are and null as an empty cell, and ends a line with CRLF', () => {
    expect(csvLine(['2026-12-01', 3, null, 7.5])).toBe('2026-12-01,3,,7.5\r\n');
  });

  it('a day has a cell per column, its money in rupees with two decimals', () => {
    const cells = toAnalyticsCsvCells(day('2026-12-01'));
    expect(cells).toHaveLength(ANALYTICS_CSV_HEADER.length);
    expect(cells.slice(0, 10)).toEqual([
      '2026-12-01',
      4,
      3,
      0,
      1,
      0,
      '400.50',
      '10.00',
      '390.50',
      '19.53',
    ]);
    expect(cells.at(-1)).toBe('4.50');
    expect(toAnalyticsCsvCells(zeroDay('2026-12-02')).at(-1)).toBeNull();
  });

  it('money text is exact paise, never a float', () => {
    expect(paiseToRupeeText(0)).toBe('0.00');
    expect(paiseToRupeeText(5)).toBe('0.05');
    expect(paiseToRupeeText(12_345)).toBe('123.45');
    expect(paiseToRupeeText(-150)).toBe('-1.50');
    expect(() => paiseToRupeeText(1.5)).toThrow(RangeError);
  });
});
