import { z } from 'zod';
import { AUTO_SLIDES } from '../domain/banner';

/** The CHECK constraints on public.stores' settings columns (test/api/store-settings.test.ts keeps them equal). */
export const STORE_SETTING_BOUNDS = {
  maxQuantityPerItem: { min: 1, max: 50 },
  lowStockThreshold: { min: 0, max: 50 },
  staffOrderListLimit: { min: 1, max: 500 },
  lastOrderMinutesBeforeClose: { min: 0, max: 240 },
  // The wait (P6.1, domain/eta.ts); the database also holds etaMaxMinutes >= etaBaseMinutes.
  etaBaseMinutes: { min: 1, max: 120 },
  etaExtraItemMinutes: { min: 0, max: 10 },
  etaParallelOrders: { min: 1, max: 20 },
  etaQueueMinutes: { min: 0, max: 20 },
  etaBufferMinutes: { min: 0, max: 30 },
  etaMaxMinutes: { min: 10, max: 240 },
  // P7-B.8, domain/prepOrder.ts; 0 = off.
  prepGroupMinutes: { min: 0, max: 30 },
  // Acceptance (P5.5) and the promise's grace (P5.9).
  acceptanceTimeoutSeconds: { min: 60, max: 900 },
  slaBufferMinutes: { min: 0, max: 60 },
  // How long a READY order waits at the counter before it expires and the store is paid (P5.9).
  pickupWindowMinutes: { min: 10, max: 240 },
} as const;

/** public.acceptance_mode. */
export const ACCEPTANCE_MODES = ['AUTO', 'LIMITED_ITEMS', 'ALL'] as const;

const setting = (name: string, { min, max }: { min: number; max: number }) =>
  z
    .number(`${name} must be a number.`)
    .int(`${name} must be a whole number.`)
    .min(min, `${name} must be at least ${min}.`)
    .max(max, `${name} must be at most ${max}.`)
    .optional();

export const updateStoreSettingsSchema = z
  .object({
    maxQuantityPerItem: setting('Quantity per item', STORE_SETTING_BOUNDS.maxQuantityPerItem),
    lowStockThreshold: setting('Low-stock threshold', STORE_SETTING_BOUNDS.lowStockThreshold),
    staffOrderListLimit: setting(
      'Staff order list limit',
      STORE_SETTING_BOUNDS.staffOrderListLimit,
    ),
    lastOrderMinutesBeforeClose: setting(
      'Last-order cutoff',
      STORE_SETTING_BOUNDS.lastOrderMinutesBeforeClose,
    ),
    etaBaseMinutes: setting('One order takes', STORE_SETTING_BOUNDS.etaBaseMinutes),
    etaExtraItemMinutes: setting('Each extra item', STORE_SETTING_BOUNDS.etaExtraItemMinutes),
    etaParallelOrders: setting('Orders made at once', STORE_SETTING_BOUNDS.etaParallelOrders),
    etaQueueMinutes: setting('Each order ahead', STORE_SETTING_BOUNDS.etaQueueMinutes),
    etaBufferMinutes: setting('Safety margin', STORE_SETTING_BOUNDS.etaBufferMinutes),
    etaMaxMinutes: setting('Longest wait', STORE_SETTING_BOUNDS.etaMaxMinutes),
    prepGroupMinutes: setting(
      'Minutes to group alike orders',
      STORE_SETTING_BOUNDS.prepGroupMinutes,
    ),
    acceptanceMode: z
      .enum(ACCEPTANCE_MODES, {
        error: `acceptanceMode must be one of ${ACCEPTANCE_MODES.join(', ')}.`,
      })
      .optional(),
    acceptanceTimeoutSeconds: setting(
      'Time to accept',
      STORE_SETTING_BOUNDS.acceptanceTimeoutSeconds,
    ),
    slaBufferMinutes: setting('Late after', STORE_SETTING_BOUNDS.slaBufferMinutes),
    pickupWindowMinutes: setting('Collect within', STORE_SETTING_BOUNDS.pickupWindowMinutes),
    staffCanEditStock: z.boolean('staffCanEditStock must be true or false.').optional(),
    allowOrderNotes: z.boolean('allowOrderNotes must be true or false.').optional(),
    whatsappInboxEnabled: z.boolean('whatsappInboxEnabled must be true or false.').optional(),
    // The banner's automatic slides this café switched off (P7-B.4); the whole list, an empty one turns all back on.
    bannerAutoOff: z
      .array(z.enum(AUTO_SLIDES, `bannerAutoOff holds only ${AUTO_SLIDES.join(', ')}.`))
      .max(AUTO_SLIDES.length)
      .transform((names) => [...new Set(names)])
      .optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'Send at least one setting to change.',
  });

export type UpdateStoreSettingsInput = z.infer<typeof updateStoreSettingsSchema>;
