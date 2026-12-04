import { cn } from '../../lib/cn';

/**
 * The paprika pitch at the top of `/` and of every store page. `full` (`/`): the whole pitch, the store list below it.
 * `compact` (a store page, which is also home when there is one store): the line alone, at title size, with the store
 * card overlapping it (`-mt-14`), so the card and View menu sit above the fold on a 640px phone.
 */
export function HomeHero({ variant = 'full' }: { variant?: 'full' | 'compact' }) {
  const compact = variant === 'compact';
  return (
    // The one permitted decorative gradient in the app.
    <section className="-mx-4 rounded-b-card bg-[linear-gradient(180deg,var(--color-brand-500),var(--color-brand-deep))] text-white lg:mx-[calc(50%-50vw)]">
      <div
        className={cn(
          'mx-auto w-full max-w-md px-4 pt-4 md:max-w-lg',
          compact ? 'pb-[72px]' : 'pb-7',
        )}
      >
        {!compact && <p className="eyebrow mb-2 text-white">Campus pickup</p>}
        <h1
          className={cn(
            'font-extrabold leading-none tracking-[-0.02em]',
            compact ? 'text-title' : 'text-display',
          )}
        >
          Skip the queue.
        </h1>
        {!compact && (
          <p className="mt-3 max-w-sm text-base font-medium leading-relaxed text-white">
            Order ahead. We&rsquo;ll prepare it while you make your way.
          </p>
        )}
      </div>
    </section>
  );
}
