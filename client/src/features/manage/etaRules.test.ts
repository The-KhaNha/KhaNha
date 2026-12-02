import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ETA_FIELDS,
  ETA_KEYS,
  estimate,
  etaExample,
  validateEtaSetting,
  type EtaSettingKey,
} from './etaRules';

// The server's shared cases (server/test/setup/etaCases.json), read rather than imported: the container build sees
// only client/, so a server import would fail its typecheck.
const ETA_CASES = (
  JSON.parse(
    readFileSync(join(__dirname, '../../../../server/test/setup/etaCases.json'), 'utf8'),
  ) as {
    cases: {
      name: string;
      settings: Parameters<typeof estimate>[0];
      lines: Parameters<typeof estimate>[0]['lines'];
      ordersAhead: number;
      expect: { low: number; high: number };
    }[];
  }
).cases;

// The form's bounds are the server's (and so the CHECK constraints, store-settings.test.ts): a drift fails here.
// Read as text, not imported: the schema imports zod, which only the server package installs (CI's client job).
const serverBounds = readFileSync(
  join(__dirname, '../../../../server/src/schemas/storeSettings.schema.ts'),
  'utf8',
);
describe('ETA_FIELDS bounds', () => {
  it.each(ETA_KEYS)('%s equals STORE_SETTING_BOUNDS', (key) => {
    const found = new RegExp(`\\b${key}: \\{ min: (\\d+), max: (\\d+) \\}`).exec(serverBounds);
    const { min, max } = ETA_FIELDS[key];
    expect({ min, max }).toEqual({ min: Number(found?.[1]), max: Number(found?.[2]) });
  });
});

describe('estimate (the server cases)', () => {
  it.each(ETA_CASES)('$name', (c) => {
    expect(estimate({ ...c.settings, lines: c.lines, ordersAhead: c.ordersAhead })).toEqual(
      c.expect,
    );
  });
});

const draft: Record<EtaSettingKey, string> = {
  etaBaseMinutes: '15',
  etaExtraItemMinutes: '1',
  etaParallelOrders: '2',
  etaQueueMinutes: '3',
  etaBufferMinutes: '3',
  etaMaxMinutes: '90',
};

describe('validateEtaSetting', () => {
  it('accepts the defaults and the bounds', () => {
    for (const k of ETA_KEYS)
      expect(validateEtaSetting(k, draft[k], draft.etaBaseMinutes)).toBeNull();
    expect(validateEtaSetting('etaExtraItemMinutes', '0', '15')).toBeNull();
    expect(validateEtaSetting('etaParallelOrders', '20', '15')).toBeNull();
  });

  it('rejects non-numbers and out-of-range values', () => {
    expect(validateEtaSetting('etaBaseMinutes', '', '15')).toBe('Enter a whole number.');
    expect(validateEtaSetting('etaBaseMinutes', '1.5', '15')).toBe('Enter a whole number.');
    expect(validateEtaSetting('etaBaseMinutes', '0', '15')).toBe('Must be between 1 and 120.');
    expect(validateEtaSetting('etaParallelOrders', '21', '15')).toBe('Must be between 1 and 20.');
  });

  it('holds the longest wait at or above one order', () => {
    expect(validateEtaSetting('etaMaxMinutes', '20', '30')).toBe(
      'Must be at least what one order takes.',
    );
    expect(validateEtaSetting('etaMaxMinutes', '30', '30')).toBeNull();
    expect(validateEtaSetting('etaMaxMinutes', '20', 'x')).toBeNull();
  });
});

describe('etaExample', () => {
  it('is the 4 orders ahead, 2-item case of the shared table', () => {
    expect(etaExample(draft)).toEqual({ low: 22, high: 25 });
  });

  it('is null while any field is invalid', () => {
    expect(etaExample({ ...draft, etaBufferMinutes: '' })).toBeNull();
  });
});
