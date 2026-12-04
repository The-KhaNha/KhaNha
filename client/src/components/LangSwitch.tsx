import { cn } from '../lib/cn';
import { useLang, type Lang } from '../lib/i18n';

// Each language names itself in its own script: someone who cannot read the current language must still find theirs.
// The visible text is short (a phone at 200% text has no room for the full names) and is the start of the full name,
// which stays the accessible name (WCAG 2.5.3).
const OPTIONS: readonly { lang: Lang; label: string; short: string }[] = [
  { lang: 'en', label: 'English', short: 'EN' },
  { lang: 'hi', label: 'हिन्दी', short: 'हि' },
];

/**
 * The staff language choice: English | हिन्दी. It saves for this device (`fp_lang`); LangGate, around the staff
 * routes, is what shows it. The group's name is in both languages for the same reason as the labels.
 */
export function LangSwitch({ className }: { className?: string }) {
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  return (
    <div
      role="group"
      aria-label="Language / भाषा"
      className={cn('inline-flex gap-0.5 rounded-card border border-line/70 p-0.5', className)}
    >
      {OPTIONS.map((option) => (
        <button
          key={option.lang}
          type="button"
          lang={option.lang === 'hi' ? 'hi' : undefined}
          aria-label={option.label}
          aria-pressed={option.lang === lang}
          onClick={() => setLang(option.lang)}
          className={cn(
            'grid min-h-11 min-w-11 place-items-center rounded-card px-3 text-sm font-semibold',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
            option.lang === lang ? 'bg-brand-500 text-white' : 'text-muted',
          )}
        >
          {option.short}
        </button>
      ))}
    </div>
  );
}
