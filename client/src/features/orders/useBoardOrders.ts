import { useMemo } from 'react';
import { useNow } from '../../lib/useNow';
import { splitPreorders } from './staffBoardRules';
import { useOrderRuns } from './useOrderRuns';
import { useOrders } from './useOrders';

/** The store's orders split into the live lanes and the pre-orders still waiting for their cutoff. */
export function useBoardOrders(storeId: string | undefined, preordersOn: boolean) {
  // Once a minute: the tickets' "Late" and "ago" move without a timer per card.
  const minute = Math.floor(useNow(60_000).getTime() / 60_000) * 60_000;
  // Keeps polling in the Stock view: an unchanged list is a bodiless 304, and the board is current when staff switch back.
  const board = useOrders({ audience: 'staff', storeId });
  const { orders } = board;
  const runs = useOrderRuns(storeId, preordersOn);
  const runsLoading = preordersOn && runs.data === null && runs.error === null;
  // A store with pre-orders off keeps none waiting, whatever an earlier read left. While the reads fail, the last copy
  // cannot say a cutoff has passed, so this device's clock does: that run's orders join the live lanes.
  const shownRuns = useMemo(() => {
    if (!preordersOn || !runs.data) return null;
    if (!runs.error) return runs.data;
    return runs.data.map((r) => ({ ...r, closed: r.closed || Date.parse(r.cutoffAt) <= minute }));
  }, [preordersOn, runs.data, runs.error, minute]);
  // Pre-orders still waiting for their cutoff are out of the live lanes, the chips and their counts.
  const { live, waiting: preordersWaiting } = useMemo(
    () => splitPreorders(orders ?? [], shownRuns, runsLoading),
    [orders, shownRuns, runsLoading],
  );
  return { ...board, minute, runs, runsLoading, shownRuns, live, preordersWaiting };
}
