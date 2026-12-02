import type { StoreSettings } from '../../types/api';
import { ETA_KEYS, validateEtaSetting, type EtaSettingKey } from './etaRules';

/** The numeric settings this form edits; the staff-stock switch lives with the stock screen (P3 PR 06). */
export type StoreSettingKey = Exclude<keyof StoreSettings, 'staffCanEditStock' | EtaSettingKey>;

/**
 * The four store settings, in display order. Bounds are not copied here: the API validates them (docs/API.md) and its
 * message is shown on a save, so a bound changed there never leaves a stale copy in this file.
 */
export const STORE_SETTING_FIELDS: Record<StoreSettingKey, { label: string; hint: string }> = {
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
};

export const STORE_SETTING_KEYS = Object.keys(STORE_SETTING_FIELDS) as StoreSettingKey[];

/** Every number the form edits: the four limits, then the wait time (etaRules.ts). */
export type EditedSettingKey = StoreSettingKey | EtaSettingKey;
export const EDITED_SETTING_KEYS: EditedSettingKey[] = [...STORE_SETTING_KEYS, ...ETA_KEYS];

export type StoreSettingsDraft = Record<EditedSettingKey, string>;

export const toStoreDraft = (s: StoreSettings): StoreSettingsDraft =>
  Object.fromEntries(EDITED_SETTING_KEYS.map((k) => [k, String(s[k])])) as StoreSettingsDraft;

/** The four limits: only a shape check, the range is the server's to judge. */
export const validateStoreSetting = (raw: string): string | null =>
  /^\d+$/.test(raw.trim()) ? null : 'Enter a whole number.';

const isEtaKey = (key: EditedSettingKey): key is EtaSettingKey =>
  (ETA_KEYS as string[]).includes(key);

/** One field of the draft: a limit by its shape, a wait setting by its bounds and max >= base (etaRules.ts). */
export const validateDraftField = (
  key: EditedSettingKey,
  draft: StoreSettingsDraft,
): string | null =>
  isEtaKey(key)
    ? validateEtaSetting(key, draft[key], draft.etaBaseMinutes)
    : validateStoreSetting(draft[key]);

export function changedStoreSettings(
  saved: StoreSettings,
  draft: StoreSettingsDraft,
): Partial<Pick<StoreSettings, EditedSettingKey>> {
  const changes: Partial<Pick<StoreSettings, EditedSettingKey>> = {};
  for (const k of EDITED_SETTING_KEYS)
    if (Number(draft[k]) !== saved[k]) changes[k] = Number(draft[k]);
  return changes;
}
