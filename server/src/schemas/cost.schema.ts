import { z } from 'zod';
import { optionalField, typedText } from './common';
import { COST_LIMITS as L } from './limits';
import { date } from './storeHours.schema';

const paise = (name: string, min: number, max: number) =>
  z
    .number(`${name} must be a number of paise.`)
    .int(`${name} must be a whole number of paise.`)
    .min(min, `${name} must be at least ${min}.`)
    .max(max, `${name} can be at most ${max}.`);

/** PUT /api/stores/:storeId/costs: one unit's cost of one dish or one add-on, from a day on. */
export const setCostSchema = z
  .strictObject({
    menuItemId: z.uuid('menuItemId must be a UUID.').optional(),
    optionId: z.uuid('optionId must be a UUID.').optional(),
    unitCostPaise: paise('unitCostPaise', 0, L.unitCostMaxPaise),
    effectiveFrom: date,
  })
  .refine((c) => (c.menuItemId === undefined) !== (c.optionId === undefined), {
    message: 'Name either menuItemId or optionId.',
    path: ['menuItemId'],
  });
export type SetCostInput = z.infer<typeof setCostSchema>;

export const EXPENSE_CATEGORIES = [
  'RENT',
  'SALARIES',
  'UTILITIES',
  'INGREDIENTS',
  'PACKAGING',
  'MAINTENANCE',
  'MARKETING',
  'OTHER',
] as const;

/** POST /api/stores/:storeId/expenses. `id` is the client's own, so a retried request records the expense once. */
export const addExpenseSchema = z.strictObject({
  id: z.uuid('id must be a UUID.'),
  category: z.enum(
    EXPENSE_CATEGORIES,
    `category must be one of: ${EXPENSE_CATEGORIES.join(', ')}.`,
  ),
  amountPaise: paise('amountPaise', 1, L.amountMaxPaise),
  incurredOn: date,
  recurrence: z
    .enum(['ONE_TIME', 'MONTHLY'], 'recurrence must be ONE_TIME or MONTHLY.')
    .default('ONE_TIME'),
  note: optionalField(typedText(L.noteMax, `Please keep it under ${L.noteMax} characters.`)),
});
export type AddExpenseInput = z.infer<typeof addExpenseSchema>;

/** GET /api/stores/:storeId/expenses: the newest, optionally those incurred between two days. */
export const expensesQuerySchema = z.strictObject({ from: date.optional(), to: date.optional() });
export type ExpensesQuery = z.infer<typeof expensesQuerySchema>;
