import { z } from 'zod';

import { typedText } from './common';
import { ORDER_WINDOW_LIMITS as L } from './limits';
import { date, time } from './storeHours.schema';

const minutes = (at: string): number => Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));
/** Minutes from the pickup day's midnight, negative before it: the order_window_minute() of the migration. */
const minuteOf = (daysBefore: number, at: string): number => -daysBefore * 1440 + minutes(at);

const daysBefore = z
  .number()
  .int('Days before must be a whole number.')
  .min(0, 'Days before cannot be negative.')
  .max(L.daysBeforeMax, `Days before can be at most ${L.daysBeforeMax}.`);
const cap = (name: string, max: number) =>
  z
    .number()
    .int(`${name} must be a whole number.`)
    .min(1, `${name} must be at least 1.`)
    .max(max, `${name} can be at most ${max}.`);

/** The day and times of one run, store-local, in the window's own terms; the window's form reuses them. */
const runTimes = {
  cutoffDaysBefore: daysBefore,
  cutoffAt: time,
  pickupFrom: time,
  pickupUntil: time,
};

type Times = {
  // A run's change may leave its opening out: the run keeps the one it has.
  opensDaysBefore?: number;
  opensAt?: string | null;
  cutoffDaysBefore: number;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
};
/** The order the database checks: orders open before they close, close by pickup, and pickup ends after it starts. */
const timesInOrder = <T extends z.ZodType<Times>>(schema: T) =>
  schema
    .refine((t) => minutes(t.pickupFrom) < minutes(t.pickupUntil), {
      message: 'Pickup must end after it starts.',
      path: ['pickupUntil'],
    })
    .refine((t) => minuteOf(t.cutoffDaysBefore, t.cutoffAt) <= minutes(t.pickupFrom), {
      message: 'Orders must close by the time pickup starts.',
      path: ['cutoffAt'],
    })
    .refine(
      (t) =>
        t.opensAt == null ||
        minuteOf(t.opensDaysBefore ?? 0, t.opensAt) < minuteOf(t.cutoffDaysBefore, t.cutoffAt),
      { message: 'Orders must open before they close.', path: ['opensAt'] },
    );

const item = z.object({
  menuItemId: z.uuid('menuItemId must be an id.'),
  maxQty: cap('The limit per run', L.maxQty).nullable(),
  fixedOptionIds: z
    .array(z.uuid('fixedOptionIds must be ids.'))
    .max(L.fixedChoices, 'Too many fixed choices.'),
});

export const saveOrderWindowSchema = timesInOrder(
  z
    .object({
      name: typedText(L.nameMax, `The name can be at most ${L.nameMax} characters.`).refine(
        (name) => name.length > 0,
        'Give the pre-order a name.',
      ),
      repeatWeekdays: z
        .array(
          z.number().int().min(1, 'Days are 1 (Monday) to 7.').max(7, 'Days are 1 (Monday) to 7.'),
        )
        .max(7, 'A week has seven days.')
        .refine((days) => new Set(days).size === days.length, 'A day is listed twice.'),
      onceOn: date.nullable(),
      opensDaysBefore: daysBefore,
      opensAt: time.nullable(),
      ...runTimes,
      maxOrders: cap('The most orders per pickup', L.maxOrders).nullable(),
      allowModifiers: z.boolean(),
      allowNotes: z.boolean(),
      items: z
        .array(item)
        .min(1, 'Pick at least one item.')
        .max(L.items, `A pre-order can have at most ${L.items} items.`)
        .refine(
          (items) => new Set(items.map((i) => i.menuItemId.toLowerCase())).size === items.length,
          'An item is listed twice.',
        ),
    })
    .refine((w) => (w.repeatWeekdays.length === 0) === (w.onceOn !== null), {
      message: 'Choose a date for a one-off pre-order, or the days it repeats on, not both.',
      path: ['onceOn'],
    })
    .refine((w) => w.opensAt !== null || w.onceOn !== null, {
      message: 'A repeating pre-order needs the time orders open.',
      path: ['opensAt'],
    }),
);
export type SaveOrderWindowInput = z.infer<typeof saveOrderWindowSchema>;

export const changeOrderWindowRunSchema = z.union([
  z.object({ skipped: z.boolean() }).strict(),
  timesInOrder(
    z
      .object({
        pickupOn: date,
        // Both or neither: left out, the run keeps its opening as stored (an opens-now one-off's, to the second).
        opensDaysBefore: daysBefore.optional(),
        opensAt: time.optional(),
        ...runTimes,
      })
      .strict()
      .refine((t) => (t.opensAt === undefined) === (t.opensDaysBefore === undefined), {
        message: 'Give both the day and the time orders open, or neither.',
        path: ['opensAt'],
      }),
  ),
]);
export type ChangeOrderWindowRunInput = z.infer<typeof changeOrderWindowRunSchema>;

/** POST …/order-window-runs/:runId/transition: "Start batch" or "Batch ready" (P7-B.5). */
export const transitionRunSchema = z.object({ status: z.enum(['PREPARING', 'READY']) }).strict();
export type TransitionRunInput = z.infer<typeof transitionRunSchema>;
