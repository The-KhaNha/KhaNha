import { useCallback } from 'react';
import type { Order, OrderCancel, OrderTimelineEntry } from '../../types/api';
import { fetchOrder, fetchStoreOrder } from '../../services/orders';
import { useResource } from '../../lib/useResource';
import { useConfig } from '../config/useConfig';
import { isTerminal } from './orderStatus';

/** The order as the page holds it: a copy handed over by the page that placed it has no timeline or `cancel`. */
type OrderView = Order & { timeline?: OrderTimelineEntry[]; cancel?: OrderCancel | null };

/** Fetches one order and polls (config `polling.orderMs`) until it reaches a terminal status. */
export function useOrder(id: string | undefined, initialData: OrderView | null = null) {
  const { polling } = useConfig();
  const fetcher = useCallback(() => {
    if (!id) return Promise.reject(new Error('Missing order id'));
    return fetchOrder(id);
  }, [id]);

  const { data, isLoading, error, reload, mutate } = useResource(fetcher, {
    key: `order:${id ?? ''}`,
    initialData: initialData && initialData.id === id ? initialData : null,
    pollInterval: (order) => (isTerminal(order.status) ? null : polling.orderMs),
    enabled: Boolean(id),
  });

  return { order: data, isLoading, error, retry: reload, mutate };
}

/** One order of a store with its timeline, for the board's detail sheet. Read once when it opens; no polling. */
export function useStoreOrder(storeId: string, orderId: string) {
  const fetcher = useCallback(() => fetchStoreOrder(storeId, orderId), [storeId, orderId]);
  const { data, isLoading, error, reload } = useResource(fetcher, {
    key: `store-order:${storeId}:${orderId}`,
  });
  return { detail: data, isLoading, error, retry: reload };
}
