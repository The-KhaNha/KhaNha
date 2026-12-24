import { useCallback } from 'react';
import { fetchStoreRuns } from '../../services/preOrders';
import { useResource } from '../../lib/useResource';
import { useConfig } from '../config/useConfig';

/** The board's pre-order runs, polled with the board; off (never asked) unless the store takes pre-orders. */
export function useOrderRuns(storeId: string | undefined, enabled: boolean) {
  const { polling } = useConfig();
  const fetcher = useCallback(() => fetchStoreRuns(storeId ?? ''), [storeId]);
  const { data, error, reload } = useResource(fetcher, {
    key: `order-runs:${storeId}`,
    pollInterval: () => polling.staffBoardMs,
    enabled: enabled && storeId !== undefined,
  });
  return { data, error, reload };
}
