import { BellRing, RefreshCw } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Skeleton } from '../components/Skeleton';
import { useStoreDisplay } from '../features/stores/useStoreDisplay';

/**
 * The grid shared by the tokens and their placeholders. Columns and type grow together so the longest token
 * (three letters, a dash and four digits) stays on one line in its tile at every width (e2e/pickup.spec.ts).
 */
const GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6 2xl:grid-cols-4';

/**
 * `/display/:storeSlug`: the counter screen. "Now serving" and the READY tokens, large enough to read across a café
 * (a TV on the wall), and nothing else: no names, no order ids, no navigation. It polls on its own; a failed poll
 * keeps the last tokens up with a small "Reconnecting" mark, because a blank screen at the rush is worse than a
 * token that lingers a few seconds.
 */
export function DisplayPage() {
  const { storeSlug = '' } = useParams();
  const { display, isLoading, error, retry } = useStoreDisplay(storeSlug);

  if (error && (!display || error.status === 404)) {
    return (
      <main className="mx-auto max-w-md px-4 py-10">
        <ErrorState
          headingLevel={1}
          title="Unable to load the counter screen."
          message={error.status === 404 ? "We couldn't find this store." : error.message}
          onRetry={retry}
          unreachable={error.isUnreachable}
          code={error.code}
        />
      </main>
    );
  }

  return (
    <main className="min-h-dvh px-4 py-6 sm:px-8 lg:px-12 lg:py-10">
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">
          <p className="eyebrow text-muted lg:text-lead">Now serving</p>
          {display ? (
            <h1 className="mt-1 wrap-anywhere text-title font-extrabold leading-tight lg:text-5xl">
              {display.storeName}
            </h1>
          ) : (
            <Skeleton className="mt-2 h-8 w-48 lg:h-12 lg:w-80" />
          )}
        </div>
        {error && (
          <p
            role="status"
            className="inline-flex items-center gap-2 rounded-full bg-gold-50 px-4 py-2 text-caption font-semibold text-gold-700 animate-fade-in lg:text-body"
          >
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden /> Reconnecting…
          </p>
        )}
      </header>

      <section aria-label="Ready for pickup" aria-live="polite" className="mt-6 lg:mt-10">
        {isLoading || !display ? (
          <div className={GRID} aria-busy aria-label="Loading">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-card lg:h-40" />
            ))}
          </div>
        ) : display.ready.length === 0 ? (
          <EmptyState
            icon={BellRing}
            tone="neutral"
            title="Nothing ready yet."
            description="Your number appears here as soon as your order is ready."
          />
        ) : (
          <ul className={GRID}>
            {display.ready.map((token) => (
              <li
                key={token}
                className="grid min-h-28 place-items-center rounded-card bg-success-500 px-3 py-5 text-center text-5xl font-extrabold whitespace-nowrap tabular-nums tracking-tight text-white shadow-success lg:min-h-40 xl:text-6xl 2xl:text-7xl"
              >
                {token}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
