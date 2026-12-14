import { useCallback } from 'react';
import type { OrderStatus } from '../../types/api';
import { fetchOrders, fetchStoreOrders } from '../../services/orders';
import { useResource } from '../../lib/useResource';
import { useConfig } from '../config/useConfig';
import { isActive } from './orderStatus';

interface UseOrdersOptions {
  status?: OrderStatus;
  /** The staff board of this store (`GET /api/stores/:storeId/orders`); without it, the signed-in customer's own. */
  storeId?: string;
  /** Whose list: the customer's own (config `polling.ordersMs`) or the staff board (`polling.staffBoardMs`). */
  audience?: 'customer' | 'staff';
}

/** Lists orders (own for customers, all for staff) and polls. */
export function useOrders({ status, storeId, audience = 'customer' }: UseOrdersOptions = {}) {
  const { polling } = useConfig();
  const pollMs = audience === 'staff' ? polling.staffBoardMs : polling.ordersMs;
  const fetcher = useCallback(
    () => (storeId ? fetchStoreOrders(storeId) : fetchOrders(status)),
    [storeId, status],
  );
  const { data, isLoading, error, reload, mutate, updatedAt } = useResource(fetcher, {
    key: `orders:${storeId ?? 'own'}:${status ?? 'all'}`,
    // A customer's history with nothing left on its way has nothing to poll for (re-rendering a long, finished one froze
    // a cheap phone ~400 ms a poll; the 2026-12-04 audit). Opening the page, a reload and a return to the tab still
    // fetch. The staff board always polls: new orders arrive into it.
    pollInterval: (orders) =>
      audience === 'staff' || orders.some((order) => isActive(order.status)) ? pollMs : null,
    // A board whose store is not known yet (an owner's branches still loading) waits: never the caller's own orders.
    enabled: audience !== 'staff' || storeId !== undefined,
  });

  return { orders: data, isLoading, error, retry: reload, mutate, updatedAt };
}
