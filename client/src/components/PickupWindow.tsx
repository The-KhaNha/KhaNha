import { TimeText } from './TimeText';

/**
 * A pre-order's pickup window, "25 Dec, 7:30 PM–8:30 PM" (P7-B.5). The start names its day, which is often not the
 * cutoff's or today's; the end is always on the start's day.
 */
export function PickupWindow({ from, until }: { from: string; until: string }) {
  return (
    <>
      <TimeText iso={from} withDay />–<TimeText iso={until} />
    </>
  );
}
