import { interpolate, tr, type Translate } from '../../lib/i18n';
import type { StoreSettings } from '../../types/api';
import type { AcceptanceKey } from './acceptanceRules';
import { ETA_KEYS, validateEtaSetting, type EtaSettingKey } from './etaRules';

/**
 * The numeric settings this form edits; the staff-stock switch lives with the stock screen (P3 PR 06), the WhatsApp
 * inbox switch above the form.
 */
export type StoreSettingKey = Exclude<
  keyof StoreSettings,
  'staffCanEditStock' | 'whatsappInboxEnabled' | 'bannerAutoOff' | AcceptanceKey | EtaSettingKey
>;

/**
 * The five store settings, in display order. Bounds are not copied here: the API validates them (docs/API.md) and its
 * message is shown on a save, so a bound changed there never leaves a stale copy in this file.
 */
export const STORE_SETTING_FIELDS: Record<StoreSettingKey, { label: string; hint: string }> = {
  maxQuantityPerItem: {
    label: tr('Most of one item per order'),
    hint: tr('A customer cannot add more than this'),
  },
  lowStockThreshold: {
    label: tr('Low-stock warning at'),
    hint: tr('Customers see "Only a few left" at or below this'),
  },
  staffOrderListLimit: {
    label: tr('Orders on the staff board'),
    hint: tr('How many of the newest orders the board lists'),
  },
  lastOrderMinutesBeforeClose: {
    label: tr('Stop orders before closing (minutes)'),
    hint: tr('0 takes orders until the store closes'),
  },
  prepGroupMinutes: {
    label: tr('Cook alike orders together (minutes)'),
    hint: tr('Orders placed this close together are lined up by dish; 0 keeps oldest first'),
  },
};

export const STORE_SETTING_KEYS = Object.keys(STORE_SETTING_FIELDS) as StoreSettingKey[];

/** Every number the form edits: the five settings above, then the wait time (etaRules.ts). */
export type EditedSettingKey = StoreSettingKey | EtaSettingKey;
export const EDITED_SETTING_KEYS: EditedSettingKey[] = [...STORE_SETTING_KEYS, ...ETA_KEYS];

export type StoreSettingsDraft = Record<EditedSettingKey, string>;

export const toStoreDraft = (s: StoreSettings): StoreSettingsDraft =>
  Object.fromEntries(EDITED_SETTING_KEYS.map((k) => [k, String(s[k])])) as StoreSettingsDraft;

/** Those five: only a shape check, the range is the server's to judge. */
export const validateStoreSetting = (raw: string, t: Translate = interpolate): string | null =>
  /^\d+$/.test(raw.trim()) ? null : t('Enter a whole number.');

const isEtaKey = (key: EditedSettingKey): key is EtaSettingKey =>
  (ETA_KEYS as string[]).includes(key);

/** One field of the draft: a limit by its shape, a wait setting by its bounds and max >= base (etaRules.ts). */
export const validateDraftField = (
  key: EditedSettingKey,
  draft: StoreSettingsDraft,
  t: Translate = interpolate,
): string | null =>
  isEtaKey(key)
    ? validateEtaSetting(key, draft[key], draft.etaBaseMinutes, t)
    : validateStoreSetting(draft[key], t);

export function changedStoreSettings(
  saved: StoreSettings,
  draft: StoreSettingsDraft,
): Partial<Pick<StoreSettings, EditedSettingKey>> {
  const changes: Partial<Pick<StoreSettings, EditedSettingKey>> = {};
  for (const k of EDITED_SETTING_KEYS)
    if (Number(draft[k]) !== saved[k]) changes[k] = Number(draft[k]);
  return changes;
}
