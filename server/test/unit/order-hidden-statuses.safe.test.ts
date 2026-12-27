import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as OrderService from '../../src/services/order.service';
import type { AuthUser } from '../../src/types/auth';

// Security scan 27 December 2026, F20: an unpaid or abandoned checkout is its customer's alone. Staff of its store,
// who reach every paid order there by id, get the same 404 as getStoreOrder gives them.
const row = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));
vi.mock('../../src/utils/supabase', () => {
  // Every builder call returns the chain; only the awaited end yields the row.
  const chain: object = new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === 'throwOnError' ? async () => ({ data: row.current }) : () => chain,
    },
  );
  return { supabaseAdmin: { from: () => chain }, raisedByDatabase: () => null };
});

let getOrder: typeof OrderService.getOrder;
beforeAll(async () => {
  vi.resetModules();
  ({ getOrder } = await import('../../src/services/order.service.js'));
});

const ORDER_ID = '7d0f4b8e-3c1a-4f5e-9b2d-1a2b3c4d5e6f';
const STORE_ID = 'store-1';
const staff: AuthUser = {
  id: 'staff-1',
  role: 'CUSTOMER',
  memberships: [{ storeId: STORE_ID, role: 'STAFF' }],
  ownedBrandIds: [],
};
const orderIn = (status: string) => ({
  id: ORDER_ID,
  status,
  user_id: 'customer-1',
  store_id: STORE_ID,
  store: { brand_id: 'brand-1' },
});

describe('getOrder for staff of the order’s store', () => {
  it('reads a paid order', async () => {
    row.current = orderIn('PLACED');
    await expect(getOrder(staff, ORDER_ID)).resolves.toMatchObject({ id: ORDER_ID });
  });

  it.each(['PENDING_PAYMENT', 'ABANDONED'])('answers 404 for a %s checkout', async (status) => {
    row.current = orderIn(status);
    await expect(getOrder(staff, ORDER_ID)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('still lets the customer read their own unpaid checkout', async () => {
    row.current = orderIn('PENDING_PAYMENT');
    await expect(
      getOrder({ ...staff, id: 'customer-1', memberships: [] }, ORDER_ID),
    ).resolves.toMatchObject({ id: ORDER_ID });
  });
});
