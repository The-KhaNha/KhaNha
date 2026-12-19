import { tr, type Translate, type Vars } from '../../lib/i18n';
import type { OrderWindowInput } from '../../services/preOrders';
import type { ModifierGroup, OrderWindow } from '../../types/api';
import { DAYS } from './hoursRules';

/**
 * The pre-order bounds, equal to the server's ORDER_WINDOW_LIMITS (schemas/limits.ts, platform constants); a server
 * test reads this block and fails when they differ.
 */
export const PRE_ORDER_LIMITS = {
  nameMax: 40,
  perStore: 50,
  items: 50,
  daysBeforeMax: 13,
  maxOrders: 10000,
  maxQty: 10000,
  fixedChoices: 20,
} as const;

/** One item of the form: the limit is typed, so it is text until the form is saved. */
export interface DraftItem {
  menuItemId: string;
  maxQty: string;
  fixedOptionIds: string[];
}

/** The form as the manager holds it. Times are "HH:MM" in the store's time zone, days are ISO (1 = Monday). */
export interface PreOrderDraft {
  name: string;
  items: DraftItem[];
  repeat: boolean;
  onceOn: string;
  weekdays: number[];
  pickupFrom: string;
  pickupUntil: string;
  opensNow: boolean;
  opensDaysBefore: number;
  opensAt: string;
  cutoffDaysBefore: number;
  cutoffAt: string;
  maxOrders: string;
  allowModifiers: boolean;
  allowNotes: boolean;
}

export const emptyDraft = (): PreOrderDraft => ({
  name: '',
  items: [],
  repeat: false,
  onceOn: '',
  weekdays: [],
  pickupFrom: '19:30',
  pickupUntil: '20:30',
  opensNow: true,
  opensDaysBefore: 3,
  opensAt: '09:00',
  cutoffDaysBefore: 0,
  cutoffAt: '17:00',
  maxOrders: '',
  allowModifiers: false,
  allowNotes: false,
});

export const draftFromWindow = (w: OrderWindow): PreOrderDraft => ({
  name: w.name,
  items: w.items.map((i) => ({
    menuItemId: i.menuItemId,
    maxQty: i.maxQty === null ? '' : String(i.maxQty),
    fixedOptionIds: [...i.fixedOptionIds],
  })),
  repeat: w.repeatWeekdays.length > 0,
  onceOn: w.onceOn ?? '',
  weekdays: [...w.repeatWeekdays].sort((a, b) => a - b),
  pickupFrom: w.pickupFrom,
  pickupUntil: w.pickupUntil,
  opensNow: w.opensAt === null,
  opensDaysBefore: w.opensDaysBefore,
  opensAt: w.opensAt ?? '09:00',
  cutoffDaysBefore: w.cutoffDaysBefore,
  cutoffAt: w.cutoffAt,
  maxOrders: w.maxOrders === null ? '' : String(w.maxOrders),
  allowModifiers: w.allowModifiers,
  allowNotes: w.allowNotes,
});

export const sameDraft = (a: PreOrderDraft, b: PreOrderDraft): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const cap = (text: string): number | null => (text.trim() === '' ? null : Number(text));

/** The body the API takes. A repeating pre-order always opens at a time; with options on, no choice is fixed. */
export const draftToBody = (d: PreOrderDraft): OrderWindowInput => ({
  name: d.name.trim(),
  repeatWeekdays: d.repeat ? [...d.weekdays].sort((a, b) => a - b) : [],
  onceOn: d.repeat ? null : d.onceOn,
  opensDaysBefore: d.opensDaysBefore,
  opensAt: !d.repeat && d.opensNow ? null : d.opensAt,
  cutoffDaysBefore: d.cutoffDaysBefore,
  cutoffAt: d.cutoffAt,
  pickupFrom: d.pickupFrom,
  pickupUntil: d.pickupUntil,
  maxOrders: cap(d.maxOrders),
  allowModifiers: d.allowModifiers,
  allowNotes: d.allowNotes,
  items: d.items.map((i) => ({
    menuItemId: i.menuItemId,
    maxQty: cap(i.maxQty),
    fixedOptionIds: d.allowModifiers ? [] : i.fixedOptionIds,
  })),
});

const minutes = (at: string): number => Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));
/** Minutes from the pickup day's midnight, negative before it: the order the server and the database check. */
const minuteOf = (daysBefore: number, at: string): number => -daysBefore * 1440 + minutes(at);

/** The times of one run (a pre-order's own, or one run moved alone). */
export interface RunTimes {
  opensNow?: boolean;
  opensDaysBefore: number;
  opensAt: string;
  cutoffDaysBefore: number;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
}

/** The first thing wrong with the times, as a text for `t(key, vars)`; null when they are in order. */
export function timesProblem(r: RunTimes): { key: string; vars?: Vars } | null {
  if (minutes(r.pickupFrom) >= minutes(r.pickupUntil))
    return { key: tr('Pickup must end after it starts.') };
  if (minuteOf(r.cutoffDaysBefore, r.cutoffAt) > minutes(r.pickupFrom))
    return { key: tr('Orders must close by the time pickup starts.') };
  if (
    !r.opensNow &&
    minuteOf(r.opensDaysBefore, r.opensAt) >= minuteOf(r.cutoffDaysBefore, r.cutoffAt)
  )
    return { key: tr('Orders must open before they close.') };
  return null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A run's opening as the store's clock reads it: days before its pickup, and the time. */
export interface RunOpening {
  opensDaysBefore: number;
  opensAt: string;
}

/**
 * The opening a run keeps when its change leaves the opening out: the same instant, so from a pickup moved to
 * `pickupOn` it is that many more (or fewer) days before.
 */
export const keptOpening = (
  run: { pickupOn: string; local: RunOpening },
  pickupOn: string,
): RunOpening => ({
  opensDaysBefore: run.local.opensDaysBefore + (daysFrom(run.pickupOn, pickupOn) || 0),
  opensAt: run.local.opensAt,
});

/** An opening the manager set: the API takes at most daysBeforeMax days before pickup. */
export const openingProblem = (o: RunOpening): { key: string; vars?: Vars } | null =>
  o.opensDaysBefore > PRE_ORDER_LIMITS.daysBeforeMax
    ? {
        key: tr('Orders can open at most {max} days before pickup.'),
        vars: { max: PRE_ORDER_LIMITS.daysBeforeMax },
      }
    : null;

/** Whole days from one YYYY-MM-DD to another (negative when `to` is earlier). */
export const daysFrom = (from: string, to: string): number =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (24 * 60 * 60 * 1000),
  );

/** The first thing wrong with the form, as a text for `t(key, vars)`; null when it can be saved. */
export function draftProblem(d: PreOrderDraft): { key: string; vars?: Vars } | null {
  const L = PRE_ORDER_LIMITS;
  if (d.name.trim() === '') return { key: tr('Give the pre-order a name.') };
  // UTF-16 units, as the API's typedText counts: an emoji is two.
  if (d.name.trim().length > L.nameMax)
    return { key: tr('The name can be at most {max} characters.'), vars: { max: L.nameMax } };
  if (d.items.length === 0) return { key: tr('Pick at least one item.') };
  if (d.items.length > L.items)
    return { key: tr('A pre-order can have at most {max} items.'), vars: { max: L.items } };
  if (d.repeat ? d.weekdays.length === 0 : !DATE.test(d.onceOn))
    return { key: d.repeat ? tr('Choose the days it repeats on.') : tr('Choose the pickup date.') };
  for (const i of d.items) {
    // Every group's bounds can allow more in total than the API takes for one item.
    if (!d.allowModifiers && i.fixedOptionIds.length > L.fixedChoices)
      return {
        key: tr('An item can have at most {max} fixed choices.'),
        vars: { max: L.fixedChoices },
      };
    const n = cap(i.maxQty);
    if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= L.maxQty))
      return {
        key: tr('A limit must be a whole number from 1 to {max}.'),
        vars: { max: L.maxQty },
      };
  }
  const orders = cap(d.maxOrders);
  if (orders !== null && !(Number.isInteger(orders) && orders >= 1 && orders <= L.maxOrders))
    return {
      key: tr('A limit must be a whole number from 1 to {max}.'),
      vars: { max: L.maxOrders },
    };
  return timesProblem({ ...d, opensNow: !d.repeat && d.opensNow });
}

/**
 * Whether options are off and an item has a group whose fixed choices fall outside its minimum and maximum: the server refuses
 * it (MODIFIER_CHOICE_REQUIRED), so the form holds Save back.
 */
export const choiceMissing = (
  d: PreOrderDraft,
  groupsOf: (menuItemId: string) => ModifierGroup[],
): boolean =>
  !d.allowModifiers &&
  d.items.some((i) =>
    groupsOf(i.menuItemId).some((g) => {
      const n = g.options.filter((o) => i.fixedOptionIds.includes(o.id)).length;
      return n < g.minSelect || n > g.maxSelect;
    }),
  );

const weekdayOf = (date: string): number | null => {
  if (!DATE.test(date)) return null;
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
};
const dayName = (iso: number, t: Translate): string => t(DAYS[(((iso - 1) % 7) + 7) % 7]!.name);

/** The pre-order's customers read it as "the sentence": what they can order, until when, and when to collect. */
export function preOrderSentence(
  d: PreOrderDraft,
  names: Record<string, string>,
  t: Translate,
): string {
  const picked = d.items.map((i) => names[i.menuItemId]).filter((n): n is string => !!n);
  const pickupDay = d.repeat ? [...d.weekdays].sort((a, b) => a - b)[0] : weekdayOf(d.onceOn);
  if (picked.length === 0 || !pickupDay) return '';

  const items =
    picked.length === 1
      ? picked[0]!
      : picked.length === 2
        ? t('{a} and {b}', { a: picked[0]!, b: picked[1]! })
        : t('{a}, {b} and {n} more', { a: picked[0]!, b: picked[1]!, n: picked.length - 2 });
  const vars = {
    items,
    close: `${dayName(pickupDay - d.cutoffDaysBefore, t)} ${d.cutoffAt}`,
    pickup: dayName(pickupDay, t),
    from: d.pickupFrom,
    until: d.pickupUntil,
  };
  const parts = [
    d.repeat || !d.opensNow
      ? t(
          'Customers can order {items} from {open} until {close} and collect it on {pickup} between {from} and {until}.',
          { ...vars, open: `${dayName(pickupDay - d.opensDaysBefore, t)} ${d.opensAt}` },
        )
      : t(
          'Customers can order {items} right away until {close} and collect it on {pickup} between {from} and {until}.',
          vars,
        ),
  ];
  if (d.repeat)
    parts.push(
      t('It repeats every week on {days}.', {
        days: [...d.weekdays]
          .sort((a, b) => a - b)
          .map((n) => dayName(n, t))
          .join(', '),
      }),
    );
  const limited = d.items.find((i) => cap(i.maxQty) !== null && names[i.menuItemId]);
  if (limited)
    parts.push(
      t('Up to {count} of {item}.', { count: limited.maxQty, item: names[limited.menuItemId]! }),
    );
  const orders = cap(d.maxOrders);
  if (orders !== null) parts.push(t('Up to {count} orders.', { count: orders }));
  if (!d.allowModifiers) parts.push(t('Customers cannot choose item options.'));
  return parts.join(' ');
}
