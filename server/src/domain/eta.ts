/** A store's six wait settings (`stores.eta_*`), in minutes except `parallel` (orders made at once). */
interface EtaSettings {
  base: number;
  extraItem: number;
  parallel: number;
  perQueued: number;
  buffer: number;
  max: number;
}

export interface EtaInput extends EtaSettings {
  lines: { quantity: number; prepOffset: number }[];
  /** PLACED and PREPARING orders at the store. */
  ordersAhead: number;
}

/**
 * The wait for a cart (P6.1), pure: the base, plus the slowest line's extra time and a little per further unit, plus
 * the queue in batches of `parallel`; clamped to [base, max]. `high` (the estimate plus the buffer) is the promise.
 * client/src/features/manage/etaRules.ts mirrors this for the settings screen's example (test/setup/etaCases.json).
 */
export function estimate(input: EtaInput): { low: number; high: number } {
  const units = input.lines.reduce((sum, line) => sum + line.quantity, 0);
  const slowest = Math.max(0, ...input.lines.map((line) => line.prepOffset));
  const items = slowest + input.extraItem * Math.max(0, units - 1);
  const queue = Math.ceil(input.ordersAhead / input.parallel) * input.perQueued;
  const low = Math.min(Math.max(input.base + items + queue, input.base), input.max);
  return { low, high: Math.min(low + input.buffer, input.max) };
}
