import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StoreSettings } from '../../types/api';
import {
  STORE_SETTING_FIELDS,
  STORE_SETTING_KEYS,
  changedStoreSettings,
  toStoreDraft,
  validateStoreSetting,
  validateDraftField,
  validatePickupWindow,
  PICKUP_WINDOW_FIELD,
} from './storeSettingsRules';

// The pickup window's bounds are the server's (and so the CHECK constraint): a drift fails here. Read as text, as
// etaRules.test.ts does: the schema imports zod, which only the server package installs.
describe('PICKUP_WINDOW_FIELD bounds', () => {
  it('equals STORE_SETTING_BOUNDS.pickupWindowMinutes', () => {
    const server = readFileSync(
      join(__dirname, '../../../../server/src/schemas/storeSettings.schema.ts'),
      'utf8',
    );
    const found = /\bpickupWindowMinutes: \{ min: (\d+), max: (\d+) \}/.exec(server);
    expect(found).not.toBeNull();
    const { min, max } = PICKUP_WINDOW_FIELD;
    expect({ min, max }).toEqual({ min: Number(found?.[1]), max: Number(found?.[2]) });
  });
});

const saved: StoreSettings = {
  allowOrderNotes: true,
  maxQuantityPerItem: 10,
  lowStockThreshold: 5,
  staffOrderListLimit: 50,
  lastOrderMinutesBeforeClose: 0,
  etaBaseMinutes: 15,
  etaExtraItemMinutes: 1,
  etaParallelOrders: 2,
  etaQueueMinutes: 3,
  etaBufferMinutes: 3,
  etaMaxMinutes: 90,
  prepGroupMinutes: 5,
  acceptanceMode: 'LIMITED_ITEMS',
  acceptanceTimeoutSeconds: 300,
  slaBufferMinutes: 10,
  pickupWindowMinutes: 30,
  staffCanEditStock: false,
  whatsappInboxEnabled: true,
  bannerAutoOff: [],
};

describe('STORE_SETTING_FIELDS', () => {
  it('words the five settings, in display order', () => {
    expect(STORE_SETTING_KEYS).toEqual([
      'maxQuantityPerItem',
      'lowStockThreshold',
      'staffOrderListLimit',
      'lastOrderMinutesBeforeClose',
      'prepGroupMinutes',
    ]);
    expect(STORE_SETTING_FIELDS).toEqual({
      maxQuantityPerItem: {
        label: 'Most of one item per order',
        hint: 'A customer cannot add more than this',
      },
      lowStockThreshold: {
        label: 'Low-stock warning at',
        hint: 'Customers see "Only a few left" at or below this',
      },
      staffOrderListLimit: {
        label: 'Orders on the staff board',
        hint: 'How many of the newest orders the board lists',
      },
      lastOrderMinutesBeforeClose: {
        label: 'Stop orders before closing (minutes)',
        hint: '0 takes orders until the store closes',
      },
      prepGroupMinutes: {
        label: 'Cook alike orders together (minutes)',
        hint: 'Orders placed this close together are lined up by dish; 0 keeps oldest first',
      },
    });
  });
});

describe('validateStoreSetting', () => {
  it.each(['0', '12', ' 12 ', '007'])('accepts %j', (raw) => {
    expect(validateStoreSetting(raw)).toBeNull();
  });

  it.each(['', ' ', 'a12', '12a', '1 2', '-3', '2.5'])('refuses %j', (raw) => {
    expect(validateStoreSetting(raw)).toBe('Enter a whole number.');
  });
});

describe('toStoreDraft / changedStoreSettings', () => {
  it('shows each number as text', () => {
    expect(toStoreDraft(saved)).toEqual({
      maxQuantityPerItem: '10',
      lowStockThreshold: '5',
      staffOrderListLimit: '50',
      lastOrderMinutesBeforeClose: '0',
      prepGroupMinutes: '5',
      etaBaseMinutes: '15',
      etaExtraItemMinutes: '1',
      etaParallelOrders: '2',
      etaQueueMinutes: '3',
      etaBufferMinutes: '3',
      etaMaxMinutes: '90',
      pickupWindowMinutes: '30',
    });
  });

  it('sends only what changed, as numbers', () => {
    expect(changedStoreSettings(saved, { ...toStoreDraft(saved), lowStockThreshold: '3' })).toEqual(
      { lowStockThreshold: 3 },
    );
    expect(changedStoreSettings(saved, toStoreDraft(saved))).toEqual({});
  });

  it('sends a changed wait setting', () => {
    expect(changedStoreSettings(saved, { ...toStoreDraft(saved), etaBaseMinutes: '20' })).toEqual({
      etaBaseMinutes: 20,
    });
  });
});

describe('validateDraftField', () => {
  it('judges a limit by shape and a wait setting by bounds and max >= base', () => {
    const draft = toStoreDraft(saved);
    expect(validateDraftField('lowStockThreshold', draft)).toBeNull();
    expect(validateDraftField('etaBaseMinutes', { ...draft, etaBaseMinutes: '0' })).toMatch(
      /between 1 and 120/,
    );
    expect(validateDraftField('etaMaxMinutes', { ...draft, etaMaxMinutes: '12' })).toMatch(
      /at least/,
    );
  });
});

describe('pickup window (P5.9)', () => {
  it('is judged by its bounds, 10 to 240 whole minutes', () => {
    expect(validatePickupWindow('10')).toBeNull();
    expect(validatePickupWindow('240')).toBeNull();
    expect(validatePickupWindow('9')).toMatch(/between 10 and 240/);
    expect(validatePickupWindow('241')).toMatch(/between 10 and 240/);
    expect(validatePickupWindow('1.5')).toBe('Enter a whole number.');
    expect(validatePickupWindow('')).toBe('Enter a whole number.');
  });

  it('is part of the draft and of what a save sends, and always (no flag)', () => {
    const draft = toStoreDraft(saved);
    expect(draft.pickupWindowMinutes).toBe('30');
    expect(
      validateDraftField('pickupWindowMinutes', { ...draft, pickupWindowMinutes: '5' }),
    ).toMatch(/between 10 and 240/);
    expect(changedStoreSettings(saved, { ...draft, pickupWindowMinutes: '45' })).toEqual({
      pickupWindowMinutes: 45,
    });
  });
});
