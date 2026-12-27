// A brand's analytics read every branch, past the Data API's 1000-row cap, before summing them (#390 review).
import { beforeAll, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../../src/utils/supabase', async (original) => ({
  ...(await original<typeof import('../../src/utils/supabase')>()),
  supabaseAdmin: { rpc },
}));

const BRAND = '00000000-0000-4000-8000-000000000001';
const branch = (i: number) => ({
  store_id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  name: `Branch ${i}`,
  slug: `branch-${i}`,
  orders_paid: 1,
  orders_collected: 1,
  orders_cancelled: 0,
  orders_rejected: 0,
  orders_expired: 0,
  gross_sales_paise: 100,
  refunds_paise: 0,
  net_sales_paise: 100,
  commission_paise: 5,
  sla_breaches: 0,
  new_customers: 0,
  rating_count: 0,
  rating_sum: 0,
});

let getBrandSummary: typeof import('../../src/services/analytics.service').getBrandSummary;

beforeAll(async () => {
  // The setup file has already loaded the real client: load the service again under the mock.
  vi.resetModules();
  ({ getBrandSummary } = await import('../../src/services/analytics.service.js'));
});

describe('getBrandSummary', () => {
  it('sums all 1001 branches, a page of 1000 at a time', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => branch(i));
    // Unpaged, the Data API cuts at 1000 rows and says nothing.
    rpc.mockImplementation(() => ({
      throwOnError: () => Promise.resolve({ data: rows.slice(0, 1000) }),
      range: (from: number, to: number) => ({
        throwOnError: () => Promise.resolve({ data: rows.slice(from, to + 1) }),
      }),
    }));
    const summary = await getBrandSummary(
      BRAND,
      { ownedBrandIds: [BRAND] },
      { from: '2026-12-01', to: '2026-12-01' },
    );
    expect(summary.branches).toHaveLength(1001);
    expect(summary.total.ordersPaid).toBe(1001);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
