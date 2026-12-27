import { tr } from '../../lib/i18n';
import type { Expense } from '../../types/api';

/** The server's `COST_LIMITS` (schemas/limits.ts), parity-tested by cost-limits-parity.safe.test.ts. */
export const COST_LIMITS = {
  unitCostMaxPaise: 10000000,
  amountMaxPaise: 1000000000,
  noteMax: 200,
} as const;

/** The first day a cost or an expense may carry: the database refuses earlier ones. */
export const COST_EARLIEST_DAY = '2020-01-01';

/** "12", "12.5" or "12.50" rupees as paise; null for anything else, or above `max` paise. */
export function parsePaise(text: string, max: number): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return paise <= max ? paise : null;
}

/** What an amount field starts with: "12" or "12.50". */
export const rupeesText = (paise: number): string =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

/** Today (YYYY-MM-DD) where the café is, whatever this phone's zone says. */
export const todayIn = (timeZone: string, now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);

/** A day a cost or an expense may carry: a date from the earliest one up to the café's today. */
export const isCostDay = (day: string, today: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= COST_EARLIEST_DAY && day <= today;

export const CATEGORY_LABELS: Record<Expense['category'], string> = {
  RENT: tr('Rent'),
  SALARIES: tr('Salaries'),
  UTILITIES: tr('Utilities'),
  INGREDIENTS: tr('Ingredients'),
  PACKAGING: tr('Packaging'),
  MAINTENANCE: tr('Maintenance'),
  MARKETING: tr('Marketing'),
  OTHER: tr('Other'),
};

export const RECURRENCE_LABELS: Record<Expense['recurrence'], string> = {
  ONE_TIME: tr('One time'),
  MONTHLY: tr('Monthly'),
};
