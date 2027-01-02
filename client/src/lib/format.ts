import { interpolate, type Translate } from './i18n';

const priceFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const timeFormatter = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const dayFormatter = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const dayYearFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** "₹1,240" — whole rupees, Indian grouping. */
export function formatPrice(value: number): string {
  return priceFormatter.format(value);
}

const paiseFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Paise as rupees: whole ones like any price, a part rupee with its paise ("₹12.50") rather than rounded. */
export function formatPaise(paise: number): string {
  return paise % 100 === 0 ? formatPrice(paise / 100) : paiseFormatter.format(paise / 100);
}

/** "19 Sep 2026" for a calendar day (YYYY-MM-DD), which names no moment and so no time zone. */
export function formatDay(day: string): string {
  return dayYearFormatter.format(new Date(`${day}T00:00:00`));
}

/** "7:42 PM" */
export function formatTime(input: string | Date): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return timeFormatter.format(date).replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** "Today, 7:42 PM" · "Yesterday, 7:42 PM" · "19 Sep, 7:42 PM" · "19 Sep 2025, 7:42 PM" */
export function formatDayTime(
  input: string | Date,
  now: Date = new Date(),
  t: Translate = interpolate,
): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return `${formatDayLabel(date, now, t)}, ${formatTime(date)}`;
}

/** "Today" · "Yesterday" · "19 Sep" · "19 Sep 2025" */
export function formatDayLabel(
  input: string | Date,
  now: Date = new Date(),
  t: Translate = interpolate,
): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, now)) return t('Today');
  if (isSameDay(date, yesterday)) return t('Yesterday');
  if (date.getFullYear() === now.getFullYear()) return dayFormatter.format(date);
  return dayYearFormatter.format(date);
}

/** "~10–15 min" */
export function formatPrepRange(minMinutes: number, maxMinutes: number): string {
  if (minMinutes === maxMinutes) return `~${maxMinutes} min`;
  return `~${minMinutes}–${maxMinutes} min`;
}

/** "Just now" · "12s ago" · "3 min ago" */
export function formatAgo(
  timestamp: number,
  now: number = Date.now(),
  t: Translate = interpolate,
): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 5) return t('Just now');
  if (seconds < 60) return t('{n}s ago', { n: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('{n} min ago', { n: minutes });
  // A pre-order can wait days on the board: hours, then days, never "2880 min ago".
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('{n} h ago', { n: hours });
  return t('{n} d ago', { n: Math.floor(hours / 24) });
}

/** First letter of a name for avatars. */
export function initialOf(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}
