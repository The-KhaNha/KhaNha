import { describe, expect, it } from 'vitest';
import type { StoreSettings } from '../../types/api';
import {
  STORE_SETTING_FIELDS,
  STORE_SETTING_KEYS,
  changedStoreSettings,
  toStoreDraft,
  validateStoreSetting,
  validateDraftField,
} from './storeSettingsRules';

const saved: StoreSettings = {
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
