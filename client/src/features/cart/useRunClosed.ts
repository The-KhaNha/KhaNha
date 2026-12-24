import { useEffect, useState } from 'react';
import { runClosed } from './cartRules';
import type { CartRun } from './cartStore';

/**
 * `runClosed` that re-renders when the cutoff passes. `recheck` reads the clock again for a tap: a phone that slept can
 * run the timer late.
 */
export function useRunClosed(run: CartRun | null): { closed: boolean; recheck: () => boolean } {
  const [tick, setTick] = useState(0);
  const cutoffAt = run?.cutoffAt;
  const closed = runClosed(run);
  useEffect(() => {
    if (!cutoffAt || closed) return;
    // A cutoff that passed between the render and here gives a negative delay: the timer fires at once and redraws.
    const left = Date.parse(cutoffAt) - Date.now();
    // A longer delay than setTimeout holds fires at once; `tick` schedules the rest.
    const id = window.setTimeout(() => setTick((n) => n + 1), Math.min(left, 2 ** 31 - 1));
    return () => window.clearTimeout(id);
  }, [cutoffAt, closed, tick]);
  return {
    closed,
    recheck: () => {
      const closed = runClosed(run);
      if (closed) setTick((n) => n + 1);
      return closed;
    },
  };
}
