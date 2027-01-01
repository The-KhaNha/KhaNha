import { useParams } from 'react-router-dom';
import { ChefHat, PackageCheck, ShoppingBag, type LucideIcon } from 'lucide-react';
import { ErrorState } from '../components/ErrorState';
import { FavouriteButton } from '../components/FavouriteButton';
import { cardClasses } from '../components/Card';
import { NotFoundPage } from './NotFound';
import { PoliciesLink } from '../components/PoliciesLink';
import { StoreCard, StoreCardSkeleton } from '../components/StoreCard';
import { StoreReviews } from '../features/reviews/StoreReviews';
import { HomeHero } from '../features/stores/HomeHero';
import { useFavouriteStores } from '../features/stores/useFavouriteStores';
import { useStoreByRef } from '../features/stores/useStores';

const steps: { icon: LucideIcon; title: string; copy: string }[] = [
  { icon: ShoppingBag, title: 'Order ahead', copy: 'Pick your food and pay online.' },
  { icon: ChefHat, title: 'We prepare it', copy: 'Made fresh while you walk over.' },
  { icon: PackageCheck, title: 'Pick it up', copy: 'Say your order number. Done.' },
];

/**
 * A store's page (`/s/:storeSlug`): the paprika field runs from the top of the viewport (TopBar tone="brand") and the
 * store card overlaps it so the storefront photo sits on red — the hunger cue.
 */
export function HomePage() {
  const { storeSlug = '' } = useParams();
  const { store, isLoading, error, retry } = useStoreByRef(storeSlug);
  // With its stars: `reviews` is decided per café and person, so /api/config's value (decided for nobody) cannot say
  // whether this café takes ratings (flag-rules.safe.test.ts). A café below ratingMinCount shows neither yet.
  const reviewsOn = Boolean(store?.rating);
  const favourites = useFavouriteStores();

  return (
    // No page-level fade: the store card's cover is the page's largest paint, and a fading ancestor delays it.
    <div className="pb-6">
      <HomeHero variant="compact" />

      <div className="relative -mt-14">
        {isLoading ? (
          <StoreCardSkeleton />
        ) : error?.status === 404 && !store ? (
          <NotFoundPage />
        ) : error && !store ? (
          <ErrorState
            compact
            title="Unable to load the shop."
            message={error.message}
            onRetry={retry}
            unreachable={error.isUnreachable}
          />
        ) : (
          store && (
            <>
              <StoreCard
                store={store}
                action={favourites.on && <FavouriteButton store={store} favourites={favourites} />}
              />
              {/* Saved copy shown, refresh failed: keep it, but say so. */}
              {error && (
                <ErrorState
                  compact
                  className="mt-3"
                  title="Showing saved shop details"
                  message="We couldn't refresh them just now."
                  retryLabel="Retry"
                  onRetry={retry}
                  unreachable={error.isUnreachable}
                />
              )}
            </>
          )
        )}
      </div>

      <section className="mt-8 animate-fade-up" aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="eyebrow text-muted">
          How it works
        </h2>
        <ol className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-2">
          {steps.map(({ icon: Icon, title, copy }, index) => (
            <li key={title} className={cardClasses('p-3.5', 'tile')}>
              <div className="flex items-center justify-between">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
                  <Icon className="h-[18px] w-[18px]" aria-hidden />
                </span>
                <span className="text-xs font-extrabold tabular-nums text-gold-700">
                  0{index + 1}
                </span>
              </div>
              <p className="mt-3 text-caption font-bold leading-tight">{title}</p>
              <p className="mt-1 text-xs leading-snug text-muted">{copy}</p>
            </li>
          ))}
        </ol>
      </section>
      {store && reviewsOn && <StoreReviews storeRef={store.slug} />}
      <PoliciesLink />
    </div>
  );
}
