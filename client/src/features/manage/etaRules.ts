import { interpolate, tr, type Translate } from '../../lib/i18n';

/** The six wait settings (`stores.eta_*`), in minutes except `parallel` (orders made at once). */
interface EtaSettings {
  base: number;
  extraItem: number;
  parallel: number;
  perQueued: number;
  buffer: number;
  max: number;
}

interface EtaInput extends EtaSettings {
  lines: { quantity: number; prepOffset: number }[];
  /** PLACED and PREPARING orders at the store. */
  ordersAhead: number;
}

/**
 * A mirror of server/src/domain/eta.ts, for the settings screen's live example only: every wait a customer sees comes
 * from the server. Held to the server by the shared cases in server/test/setup/etaCases.json (etaRules.test.ts).
 */
export function estimate(input: EtaInput): { low: number; high: number } {
  const units = input.lines.reduce((sum, line) => sum + line.quantity, 0);
  const slowest = Math.max(0, ...input.lines.map((line) => line.prepOffset));
  const items = slowest + input.extraItem * Math.max(0, units - 1);
  const queue = Math.ceil(input.ordersAhead / input.parallel) * input.perQueued;
  const low = Math.min(Math.max(input.base + items + queue, input.base), input.max);
  return { low, high: Math.min(low + input.buffer, input.max) };
}

export type EtaSettingKey =
  | 'etaBaseMinutes'
  | 'etaExtraItemMinutes'
  | 'etaParallelOrders'
  | 'etaQueueMinutes'
  | 'etaBufferMinutes'
  | 'etaMaxMinutes';

/**
 * The six settings in display order, in plain words. Bounds mirror the server's STORE_SETTING_BOUNDS so the form can
 * say so before a save; the server stays the judge (a 400 names the field), so a drift here only costs a round-trip.
 */
export const ETA_FIELDS: Record<
  EtaSettingKey,
  { label: string; hint: string; min: number; max: number }
> = {
  etaBaseMinutes: {
    label: tr('One order takes about (minutes)'),
    hint: tr('A single item, with no queue'),
    min: 1,
    max: 120,
  },
  etaExtraItemMinutes: {
    label: tr('Each extra item adds (minutes)'),
    hint: tr('For every item after the first'),
    min: 0,
    max: 10,
  },
  etaParallelOrders: {
    label: tr('Orders you make at once'),
    hint: tr('How many orders the kitchen works on together'),
    min: 1,
    max: 20,
  },
  etaQueueMinutes: {
    label: tr('Each order ahead adds (minutes)'),
    hint: tr('Per group of orders waiting in line'),
    min: 0,
    max: 20,
  },
  etaBufferMinutes: {
    label: tr('Safety margin (minutes)'),
    hint: tr('Added on top so a promise is rarely missed'),
    min: 0,
    max: 30,
  },
  etaMaxMinutes: {
    label: tr('Never promise more than (minutes)'),
    hint: tr('The longest wait a customer is ever shown'),
    min: 10,
    max: 240,
  },
};

export const ETA_KEYS = Object.keys(ETA_FIELDS) as EtaSettingKey[];

/** One field's error, or null. `base` is the draft's base text, for the max >= base check. */
export function validateEtaSetting(
  key: EtaSettingKey,
  raw: string,
  base: string,
  t: Translate = interpolate,
): string | null {
  const { min, max } = ETA_FIELDS[key];
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return t('Enter a whole number.');
  const value = Number(text);
  if (value < min || value > max) return t('Must be between {min} and {max}.', { min, max });
  if (key === 'etaMaxMinutes' && /^\d+$/.test(base.trim()) && value < Number(base))
    return t('Must be at least what one order takes.');
  return null;
}

/** The settings screen's example: 4 orders ahead, a 2-item order. Null while a field holds no valid number. */
export function etaExample(draft: Record<EtaSettingKey, string>): {
  low: number;
  high: number;
} | null {
  if (ETA_KEYS.some((k) => validateEtaSetting(k, draft[k], draft.etaBaseMinutes) !== null))
    return null;
  const n = (k: EtaSettingKey) => Number(draft[k]);
  return estimate({
    base: n('etaBaseMinutes'),
    extraItem: n('etaExtraItemMinutes'),
    parallel: n('etaParallelOrders'),
    perQueued: n('etaQueueMinutes'),
    buffer: n('etaBufferMinutes'),
    max: n('etaMaxMinutes'),
    lines: [{ quantity: 2, prepOffset: 0 }],
    ordersAhead: 4,
  });
}
