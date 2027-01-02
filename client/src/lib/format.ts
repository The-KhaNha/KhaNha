import { interpolate, type Translate } from './i18n';

const priceFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const DATE_OPTIONS = {
  time: { hour: 'numeric', minute: '2-digit', hour12: true },
  day: { day: 'numeric', month: 'short' },
  dayYear: { day: 'numeric', month: 'short', year: 'numeric' },
  // The calendar day an instant falls on, for comparing days (read as parts by dayKey).
  ymd: { year: 'numeric', month: '2-digit', day: '2-digit' },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * One formatter per kind and zone, built once. No zone is the device's; a store's moments (pickup, cut-off, the cancel
 * window) pass the store's IANA zone, so a phone in another zone shows them as the café's own text does (TODO 36).
 */
function formatter(kind: keyof typeof DATE_OPTIONS, timeZone?: string): Intl.DateTimeFormat {
  const key = `${kind}|${timeZone ?? ''}`;
  let made = formatters.get(key);
  if (!made) {
    made = new Intl.DateTimeFormat(kind === 'ymd' ? 'en-CA' : 'en-IN', {
      ...DATE_OPTIONS[kind],
      timeZone,
    });
    formatters.set(key, made);
  }
  return made;
}

/**
 * The YYYY-MM-DD day `date` falls on. Built from the parts, not the formatted string: the en-CA pattern has differed
 * between ICU builds.
 */
function dayKey(date: Date, timeZone?: string): string {
  const parts = Object.fromEntries(
    formatter('ymd', timeZone)
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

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
  return formatter('dayYear').format(new Date(`${day}T00:00:00`));
}

/** "7:42 PM", in `timeZone` when given (else the device's). */
export function formatTime(input: string | Date, timeZone?: string): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return formatter('time', timeZone)
    .format(date)
    .replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

/** "Today, 7:42 PM" · "Yesterday, 7:42 PM" · "19 Sep, 7:42 PM" · "19 Sep 2025, 7:42 PM" */
export function formatDayTime(
  input: string | Date,
  now: Date = new Date(),
  t: Translate = interpolate,
  timeZone?: string,
): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  return `${formatDayLabel(date, now, t, timeZone)}, ${formatTime(date, timeZone)}`;
}

/** "Today" · "Yesterday" · "19 Sep" · "19 Sep 2025", the days as they fall in `timeZone` (else the device's). */
export function formatDayLabel(
  input: string | Date,
  now: Date = new Date(),
  t: Translate = interpolate,
  timeZone?: string,
): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  const day = dayKey(date, timeZone);
  const today = dayKey(now, timeZone);
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  // The calendar day before today's, on UTC dates: exact across a daylight-saving change, unlike "now minus 24 h".
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  if (day === today) return t('Today');
  if (day === yesterday) return t('Yesterday');
  return formatter(day.slice(0, 4) === today.slice(0, 4) ? 'day' : 'dayYear', timeZone).format(
    date,
  );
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
