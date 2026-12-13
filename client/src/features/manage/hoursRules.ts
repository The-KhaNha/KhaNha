import { tr } from '../../lib/i18n';
import type { NewException } from '../../services/stores';
import type { StoreHours } from '../../types/api';

/** Monday first, as the ISO weekday numbers the API uses. */
export const DAYS = [
  { day: 1, name: tr('Monday') },
  { day: 2, name: tr('Tuesday') },
  { day: 3, name: tr('Wednesday') },
  { day: 4, name: tr('Thursday') },
  { day: 5, name: tr('Friday') },
  { day: 6, name: tr('Saturday') },
  { day: 7, name: tr('Sunday') },
] as const;

export interface Interval {
  opensAt: string;
  closesAt: string;
}
/** The week as the editor holds it: one list of intervals per ISO weekday. */
export type Week = Record<number, Interval[]>;

// The API caps a day at 6 intervals (docs/API.md PUT /stores/:storeId/hours); the server still enforces it.
export const MAX_INTERVALS_PER_DAY = 6;
const NEW_INTERVAL: Interval = { opensAt: '09:00', closesAt: '17:00' };

export const weekFromHours = (hours: StoreHours[]): Week => {
  const week: Week = Object.fromEntries(DAYS.map(({ day }) => [day, [] as Interval[]]));
  for (const { dayOfWeek, opensAt, closesAt } of hours)
    week[dayOfWeek]?.push({ opensAt, closesAt });
  return week;
};

export const weekToHours = (week: Week): StoreHours[] =>
  DAYS.flatMap(({ day }) => (week[day] ?? []).map((i) => ({ dayOfWeek: day, ...i })));

/** Room for one more interval after the day's last: none once it runs to 23:59 or past midnight. */
export const canAddInterval = (intervals: Interval[]): boolean => {
  const last = intervals.at(-1);
  return !last || (last.closesAt > last.opensAt && last.closesAt < '23:59');
};

export const addInterval = (week: Week, day: number): Week => {
  const last = week[day]?.at(-1);
  // After the last interval a day already has: from its close to the end of the day.
  const next = last ? { opensAt: last.closesAt, closesAt: '23:59' } : NEW_INTERVAL;
  return { ...week, [day]: [...(week[day] ?? []), next] };
};

export const removeInterval = (week: Week, day: number, index: number): Week => ({
  ...week,
  [day]: (week[day] ?? []).filter((_, i) => i !== index),
});

export const editInterval = (week: Week, day: number, index: number, patch: Partial<Interval>) => ({
  ...week,
  [day]: (week[day] ?? []).map((i, n) => (n === index ? { ...i, ...patch } : i)),
});

/** Gives each of `days` its own copy of `from`'s intervals; the other days are left as they are. */
export const copyDayTo = (week: Week, from: number, days: number[]): Week => ({
  ...week,
  ...Object.fromEntries(days.map((d) => [d, (week[from] ?? []).map((i) => ({ ...i }))])),
});

export const sameWeek = (a: Week, b: Week) =>
  JSON.stringify(weekToHours(a)) === JSON.stringify(weekToHours(b));

/** A time input is empty while being typed; the server says what else is wrong. */
export const weekIsComplete = (week: Week) =>
  weekToHours(week).every((i) => i.opensAt !== '' && i.closesAt !== '' && i.opensAt !== i.closesAt);

export type ExceptionPreset = 'closed' | 'late';
export const PRESETS: { id: ExceptionPreset; label: string }[] = [
  { id: 'closed', label: tr('Closed for …') },
  { id: 'late', label: tr('Late hours') },
];

/** The first guess for a preset; the manager edits it before adding. */
export const presetDraft = (preset: ExceptionPreset, today: string): NewException =>
  preset === 'closed'
    ? { startsOn: today, endsOn: today, kind: 'CLOSED', label: 'Closed for ' }
    : {
        startsOn: today,
        endsOn: today,
        kind: 'SPECIAL_HOURS',
        opensAt: '09:00',
        closesAt: '23:00',
        label: 'Late hours',
      };

/** `YYYY-MM-DD` of the device's today. */
export const localToday = (now = new Date()) => now.toLocaleDateString('en-CA');

/** The request body for a draft: a CLOSED day carries no times. */
export const exceptionBody = (draft: NewException): NewException => ({
  startsOn: draft.startsOn,
  endsOn: draft.endsOn,
  kind: draft.kind,
  label: draft.label.trim(),
  ...(draft.kind === 'SPECIAL_HOURS' ? { opensAt: draft.opensAt, closesAt: draft.closesAt } : {}),
});

/** "9:00 AM" for "09:00": the form the café reads the time in. */
export const timeLabel = (time: string): string => {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const QUARTER_HOURS = Array.from(
  { length: 96 },
  (_, n) =>
    `${String(Math.floor(n / 4)).padStart(2, '0')}:${String((n % 4) * 15).padStart(2, '0')}`,
);

/**
 * The time pickers' options: every 15 minutes, plus 23:59 (what "add a slot" ends a day with) and a saved time off
 * that step, so an existing value is always selectable and never silently rewritten.
 */
export const timeOptions = (current: string): { value: string; label: string }[] =>
  [...new Set([...QUARTER_HOURS, '23:59', ...(current ? [current] : [])])]
    .sort()
    .map((value) => ({ value, label: timeLabel(value) }));
