import { z } from 'zod';

import { HOURS_LIMITS } from './limits';

export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time as HH:MM (24-hour).');
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD.')
  .refine((d) => {
    // A month past 12 is an Invalid Date, whose toISOString() throws: a 500 instead of this 400.
    const at = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(d);
  }, 'That date does not exist.');

export const setStoreHoursSchema = z.object({
  hours: z
    .array(
      z
        .object({
          dayOfWeek: z
            .number()
            .int()
            .min(1, 'dayOfWeek is 1 (Monday) to 7.')
            .max(7, 'dayOfWeek is 1 (Monday) to 7.'),
          opensAt: time,
          closesAt: time,
        })
        .refine(
          (h) => h.opensAt !== h.closesAt,
          'An interval cannot open and close at the same time.',
        ),
    )
    .max(7 * HOURS_LIMITS.intervalsPerDay, 'Too many intervals.')
    .refine(
      (hours) =>
        [1, 2, 3, 4, 5, 6, 7].every(
          (day) => hours.filter((h) => h.dayOfWeek === day).length <= HOURS_LIMITS.intervalsPerDay,
        ),
      `At most ${HOURS_LIMITS.intervalsPerDay} intervals a day.`,
    ),
});
export type SetStoreHoursInput = z.infer<typeof setStoreHoursSchema>;

/** Whole days from one YYYY-MM-DD to another (both already valid dates). */
const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (24 * 60 * 60 * 1000),
  );

export const createExceptionSchema = z
  .object({
    startsOn: date,
    endsOn: date,
    kind: z.enum(['CLOSED', 'SPECIAL_HOURS'], 'kind must be CLOSED or SPECIAL_HOURS.'),
    opensAt: time.optional(),
    closesAt: time.optional(),
    label: z.string().trim().min(2, 'The label is too short.').max(60, 'The label is too long.'),
  })
  .refine((e) => e.endsOn >= e.startsOn, {
    message: 'endsOn cannot be before startsOn.',
    path: ['endsOn'],
  })
  .refine((e) => daysBetween(e.startsOn, e.endsOn) < HOURS_LIMITS.exceptionMaxDays, {
    message: `An exception lasts at most ${HOURS_LIMITS.exceptionMaxDays} days.`,
    path: ['endsOn'],
  })
  .refine(
    (e) =>
      daysBetween(new Date().toISOString().slice(0, 10), e.endsOn) <=
      HOURS_LIMITS.exceptionMaxDaysAhead,
    {
      message: `An exception ends at most ${HOURS_LIMITS.exceptionMaxDaysAhead} days from today.`,
      path: ['endsOn'],
    },
  )
  .refine(
    (e) =>
      e.kind === 'CLOSED'
        ? e.opensAt === undefined && e.closesAt === undefined
        : e.opensAt !== undefined && e.closesAt !== undefined && e.opensAt !== e.closesAt,
    { message: 'SPECIAL_HOURS needs opensAt and closesAt (different); CLOSED takes neither.' },
  );
export type CreateExceptionInput = z.infer<typeof createExceptionSchema>;
