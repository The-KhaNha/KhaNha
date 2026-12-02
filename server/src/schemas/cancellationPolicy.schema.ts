import { z } from 'zod';

import { EDITABLE_STAGES, POLICY_LIMITS } from '../domain/cancellation';

const rule = z.strictObject({
  stage: z.enum(EDITABLE_STAGES, 'stage is PLACED or PREPARING.'),
  withinMinutesOfPayment: z
    .number('withinMinutesOfPayment must be a number.')
    .int('withinMinutesOfPayment must be a whole number.')
    .min(1, 'withinMinutesOfPayment must be at least 1.')
    .max(
      POLICY_LIMITS.windowMinutesMax,
      `withinMinutesOfPayment must be at most ${POLICY_LIMITS.windowMinutesMax}.`,
    )
    .optional(),
  customerMayCancel: z.boolean('customerMayCancel must be true or false.'),
  refundPercent: z
    .number('refundPercent must be a number.')
    .int('refundPercent must be a whole number.')
    .min(0, 'refundPercent must be at least 0.')
    .max(100, 'refundPercent must be at most 100.'),
});

/**
 * PUT /api/stores/:storeId/cancellation-policy: a template, or CUSTOM with the rules for the two stages a store sets.
 * The guardrails that need the site's maximum fee are checked by the service (domain/cancellation.ts validateRules).
 */
export const setCancellationPolicySchema = z.discriminatedUnion(
  'template',
  [
    z.strictObject({ template: z.enum(['FLEXIBLE', 'STANDARD', 'STRICT']) }),
    z.strictObject({
      template: z.literal('CUSTOM'),
      rules: z
        .array(rule, 'rules must be a list.')
        .min(EDITABLE_STAGES.length, 'Give a rule for each of PLACED and PREPARING.')
        .max(EDITABLE_STAGES.length * (POLICY_LIMITS.windowsPerStageMax + 1), 'Too many rules.'),
    }),
  ],
  'template is FLEXIBLE, STANDARD, STRICT or CUSTOM.',
);

export type SetCancellationPolicyInput = z.infer<typeof setCancellationPolicySchema>;
