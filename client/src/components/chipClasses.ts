import { cn } from '../lib/cn';

/** A 44px toggle chip (a `<button aria-pressed>`): the review sheet's tags and a store's cuisine. */
export const chipClasses = (on: boolean) =>
  cn(
    'inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50',
    on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-surface text-muted',
  );
