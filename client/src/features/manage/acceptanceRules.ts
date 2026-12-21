import { interpolate, tr, type Translate } from '../../lib/i18n';
import type { AcceptanceMode, StoreSettings } from '../../types/api';

/** The acceptance settings (P5.5, behind the `acceptance_flow` flag); edited apart from the limits form's numbers. */
export type AcceptanceKey = 'acceptanceMode' | 'acceptanceTimeoutSeconds' | 'slaBufferMinutes';
type AcceptanceNumberKey = Exclude<AcceptanceKey, 'acceptanceMode'>;

/** The server's defaults, shown while an older API has not sent the field. */
const DEFAULTS = {
  acceptanceMode: 'AUTO',
  acceptanceTimeoutSeconds: 300,
  slaBufferMinutes: 10,
} as const;

export const ACCEPTANCE_MODES: readonly { value: AcceptanceMode; label: string }[] = [
  { value: 'AUTO', label: tr('Never ask: every paid order starts at once') },
  { value: 'LIMITED_ITEMS', label: tr('Ask only when an order has a stock-counted item') },
  { value: 'ALL', label: tr('Ask for every order') },
];

/** Bounds mirror the server's; it stays the judge (a 400 names the field), so a drift only costs a round-trip. */
export const ACCEPTANCE_FIELDS: Record<
  AcceptanceNumberKey,
  { label: string; hint: string; min: number; max: number }
> = {
  acceptanceTimeoutSeconds: {
    label: tr('Time to answer (seconds)'),
    hint: tr('After this the order is rejected and refunded'),
    min: 60,
    max: 900,
  },
  slaBufferMinutes: {
    label: tr('Late after the promise by (minutes)'),
    hint: tr('How far past the promised time an order counts as late'),
    min: 0,
    max: 60,
  },
};

export const ACCEPTANCE_NUMBER_KEYS = Object.keys(ACCEPTANCE_FIELDS) as AcceptanceNumberKey[];

export interface AcceptanceDraft {
  acceptanceMode: AcceptanceMode;
  acceptanceTimeoutSeconds: string;
  slaBufferMinutes: string;
}

export const toAcceptanceDraft = (s: StoreSettings): AcceptanceDraft => ({
  acceptanceMode: s.acceptanceMode ?? DEFAULTS.acceptanceMode,
  acceptanceTimeoutSeconds: String(s.acceptanceTimeoutSeconds ?? DEFAULTS.acceptanceTimeoutSeconds),
  slaBufferMinutes: String(s.slaBufferMinutes ?? DEFAULTS.slaBufferMinutes),
});

export function validateAcceptanceField(
  key: AcceptanceNumberKey,
  raw: string,
  t: Translate = interpolate,
): string | null {
  const { min, max } = ACCEPTANCE_FIELDS[key];
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return t('Enter a whole number.');
  const value = Number(text);
  return value < min || value > max ? t('Must be between {min} and {max}.', { min, max }) : null;
}

/** Only what differs from the saved settings, so a save never resends (or invents) the rest. */
export function changedAcceptance(
  saved: StoreSettings,
  draft: AcceptanceDraft,
): Partial<Pick<StoreSettings, AcceptanceKey>> {
  const was = toAcceptanceDraft(saved);
  const changes: Partial<Pick<StoreSettings, AcceptanceKey>> = {};
  if (draft.acceptanceMode !== was.acceptanceMode) changes.acceptanceMode = draft.acceptanceMode;
  for (const k of ACCEPTANCE_NUMBER_KEYS)
    if (Number(draft[k]) !== Number(was[k])) changes[k] = Number(draft[k]);
  return changes;
}
