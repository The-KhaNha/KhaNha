// The shared wait case table (P6.1): domain/eta.ts's expected outcomes, run through it by test/unit/eta.safe.test.ts
// and through client/src/features/manage/etaRules.ts by its test, so the settings screen's example cannot drift.
// Plain data, no imports: the client's test reads this file.

export interface EtaCase {
  name: string;
  settings: {
    base: number;
    extraItem: number;
    parallel: number;
    perQueued: number;
    buffer: number;
    max: number;
  };
  lines: { quantity: number; prepOffset: number }[];
  ordersAhead: number;
  expect: { low: number; high: number };
}

const DEFAULTS = { base: 15, extraItem: 1, parallel: 2, perQueued: 3, buffer: 3, max: 90 };

export const ETA_CASES: EtaCase[] = [
  {
    name: 'one plain item, nothing ahead: the base, plus the buffer',
    settings: DEFAULTS,
    lines: [{ quantity: 1, prepOffset: 0 }],
    ordersAhead: 0,
    expect: { low: 15, high: 18 },
  },
  {
    name: 'two items with 4 orders ahead: the settings screen example',
    settings: DEFAULTS,
    lines: [{ quantity: 2, prepOffset: 0 }],
    ordersAhead: 4,
    expect: { low: 22, high: 25 },
  },
  {
    name: 'only the slowest line adds its extra time',
    settings: DEFAULTS,
    lines: [
      { quantity: 1, prepOffset: 5 },
      { quantity: 1, prepOffset: 8 },
    ],
    ordersAhead: 0,
    expect: { low: 24, high: 27 },
  },
  {
    name: 'a part batch ahead counts as a whole one',
    settings: DEFAULTS,
    lines: [{ quantity: 1, prepOffset: 0 }],
    ordersAhead: 3,
    expect: { low: 21, high: 24 },
  },
  {
    name: 'never more than the maximum, and the buffer is cut by it',
    settings: { ...DEFAULTS, max: 20 },
    lines: [{ quantity: 1, prepOffset: 0 }],
    ordersAhead: 10,
    expect: { low: 20, high: 20 },
  },
  {
    name: 'an empty cart is the base',
    settings: DEFAULTS,
    lines: [],
    ordersAhead: 0,
    expect: { low: 15, high: 18 },
  },
];
