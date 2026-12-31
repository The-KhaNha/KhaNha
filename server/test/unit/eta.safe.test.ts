import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { estimate, type EtaInput } from '../../src/domain/eta';
import { STORE_SETTING_BOUNDS as B } from '../../src/schemas/storeSettings.schema';

// Read, not imported: the client's test reads the same file (test/setup/etaCases.json).
const ETA_CASES = (
  JSON.parse(readFileSync(join(__dirname, '../setup/etaCases.json'), 'utf8')) as {
    cases: {
      name: string;
      settings: Omit<EtaInput, 'lines' | 'ordersAhead'>;
      lines: EtaInput['lines'];
      ordersAhead: number;
      expect: { low: number; high: number };
    }[];
  }
).cases;

describe('estimate: the shared case table', () => {
  it.each(ETA_CASES)('$name', ({ settings, lines, ordersAhead, expect: want }) => {
    expect(estimate({ ...settings, lines, ordersAhead })).toEqual(want);
  });
});

// Settings inside their bounds (max at least the base, as the database holds), lines and a queue.
const input = fc
  .record({
    base: fc.integer({ min: B.etaBaseMinutes.min, max: B.etaBaseMinutes.max }),
    extraItem: fc.integer({ min: B.etaExtraItemMinutes.min, max: B.etaExtraItemMinutes.max }),
    parallel: fc.integer({ min: B.etaParallelOrders.min, max: B.etaParallelOrders.max }),
    perQueued: fc.integer({ min: B.etaQueueMinutes.min, max: B.etaQueueMinutes.max }),
    buffer: fc.integer({ min: B.etaBufferMinutes.min, max: B.etaBufferMinutes.max }),
    max: fc.integer({ min: B.etaMaxMinutes.min, max: B.etaMaxMinutes.max }),
    lines: fc.array(
      fc.record({
        quantity: fc.integer({ min: 1, max: 50 }),
        prepOffset: fc.integer({ min: 0, max: 60 }),
      }),
      { maxLength: 10 },
    ),
    ordersAhead: fc.integer({ min: 0, max: 500 }),
  })
  .filter((i) => i.max >= i.base);

describe('estimate: properties', () => {
  it('stays within [base, max], and high is low plus the buffer unless the maximum cuts it', () => {
    fc.assert(
      fc.property(input, (i) => {
        const { low, high } = estimate(i);
        expect(low).toBeGreaterThanOrEqual(i.base);
        expect(high).toBeLessThanOrEqual(i.max);
        expect(high).toBe(Math.min(low + i.buffer, i.max));
      }),
    );
  });

  const grows = (bump: (i: EtaInput) => EtaInput) => () =>
    fc.assert(
      fc.property(input, (i) => {
        expect(estimate(bump(i)).low).toBeGreaterThanOrEqual(estimate(i).low);
      }),
    );
  it(
    'never falls as orders queue',
    grows((i) => ({ ...i, ordersAhead: i.ordersAhead + 1 })),
  );
  it(
    'never falls with another unit',
    grows((i) => ({ ...i, lines: [...i.lines, { quantity: 1, prepOffset: 0 }] })),
  );
  it(
    'never falls when an item takes longer',
    grows((i) => ({ ...i, lines: i.lines.map((l) => ({ ...l, prepOffset: l.prepOffset + 1 })) })),
  );
});
