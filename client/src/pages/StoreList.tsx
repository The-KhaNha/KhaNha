import { Fragment, useDeferredValue, useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { SearchX, Store as StoreIcon, X } from 'lucide-react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { FavouriteButton } from '../components/FavouriteButton';
import { IconButton } from '../components/IconButton';
import { Input } from '../components/Input';
import { PoliciesLink } from '../components/PoliciesLink';
import { Skeleton } from '../components/Skeleton';
import { StoreBanner } from '../components/StoreBanner';
import { StoreCard, StoreCardSkeleton } from '../components/StoreCard';
import { selectUser, STORE_SEARCH_DRAFT_KEY, useAuthStore } from '../features/auth/authStore';
import { useConfig } from '../features/config/useConfig';
import { readFavouriteCount, rememberFavouriteCount } from '../features/stores/favouriteMemory';
import { HomeHero } from '../features/stores/HomeHero';
import { NearYouRow } from '../features/stores/NearYouRow';
import { usePositionStore } from '../features/stores/positionStore';
import { useGeolocation } from '../lib/useGeolocation';
import {
  homeSections,
  rankStores,
  reasonLine,
  searchStores,
  type RankedStore,
} from '../features/stores/storeRules';
import { useFavouriteStores } from '../features/stores/useFavouriteStores';
import { useStores } from '../features/stores/useStores';
import { useSessionDraft } from '../lib/sessionDraft';
import type { StoreSummary } from '../types/api';

/** Presentation constant: fewer stores than this are all in view, so there is nothing to search. */
const SEARCH_FROM_STORES = 6;
const NO_QUERY = { q: '' };
/** Presentation constant: My restaurants shows this many before "Show all". */
const MINE_SHOWN = 3;

/** Keyed on the account: a session that changes under the open page must not keep the previous person's search. */
export function StoreListPage() {
  const userId = useAuthStore((s) => selectUser(s)?.id);
  return <StoreList key={userId} />;
}

/**
 * `/`: the pitch, then the stores grouped by area below it (not overlapping it: an area heading on the paprika could
 * not be read). With one active store there is nothing to choose, so the visitor goes straight to its page.
 */
function StoreList() {
  const { stores, banner, isLoading, error, retry, updatedAt } = useStores();
  const { features, discovery } = useConfig();
  const [{ q }, setSearch] = useSessionDraft(STORE_SEARCH_DRAFT_KEY, NO_QUERY);
  const query = useDeferredValue(q);
  const searchBox = useRef<HTMLInputElement>(null);
  // Filtered here from the list already loaded: a search sends nothing and works on the saved copy.
  const searchable = !!features.discovery && (stores?.length ?? 0) >= SEARCH_FROM_STORES;
  const tagLabels = new Map(discovery.tags.map((tag) => [tag.id, tag.label]));
  const labelsOf = (ids: string[]) =>
    features.discovery ? ids.flatMap((id) => tagLabels.get(id) ?? []) : [];
  const matches =
    searchable && query.trim() ? searchStores(stores ?? [], query, tagLabels) : undefined;
  const favourites = useFavouriteStores();
  const [showAll, setShowAll] = useState(false);
  const position = usePositionStore((s) => s.position);
  // Ranked here, on the device, from the public list: the position never leaves it (ADR-014).
  const near =
    features.discovery && position
      ? { position, radiusKm: discovery.radiusKm, weights: discovery.rankWeights }
      : undefined;
  const sections = homeSections(stores ?? [], favourites.storeIds, near);
  // Held here, not in the row: the row moves when My restaurants appears, and must not forget a denial or an ask.
  const geo = useGeolocation();
  // Where focus goes once the control that was pressed is gone: Near you's heading, or the first card Show all drew.
  // With no Near you section (every café in reach is kept, or none is in reach): My restaurants or the row's message.
  // A ref, not state: the press itself re-renders (the position or Show all changes), and the effect after it focuses.
  const focusAfter = useRef<'near' | 'more' | null>(null);
  const nearHeading = useRef<HTMLHeadingElement>(null);
  const mineList = useRef<HTMLUListElement>(null);
  const mineHeading = useRef<HTMLHeadingElement>(null);
  const nearBox = useRef<HTMLDivElement>(null);
  const noneInReach = !!near && rankStores(stores ?? [], near).length === 0;
  useEffect(() => {
    if (focusAfter.current === 'near')
      (nearHeading.current ?? (noneInReach ? nearBox.current : mineHeading.current))?.focus();
    if (focusAfter.current === 'more') mineList.current?.querySelectorAll('a')[MINE_SHOWN]?.focus();
    focusAfter.current = null;
  });
  const nearRow = !!features.discovery && !matches && (stores ?? []).some((s) => s.location) && (
    <div ref={nearBox} tabIndex={-1} className="focus:outline-none">
      <NearYouRow
        geo={geo}
        radiusKm={discovery.radiusKm}
        // All stores, favourites too: a kept café in reach is in reach, though it is drawn in My restaurants.
        empty={noneInReach}
        onLocated={() => (focusAfter.current = 'near')}
      />
    </div>
  );
  const leading = sections.some((section) => section.kind !== 'area');
  const mineCount = sections[0]?.kind === 'mine' ? sections[0].stores.length : 0;
  // The space My restaurants will take, from what the last visit drew, so the list below does not jump.
  const holding = favourites.isLoading ? readFavouriteCount() : 0;
  useEffect(() => {
    if (favourites.loaded && stores) rememberFavouriteCount(mineCount);
  }, [favourites.loaded, stores, mineCount]);
  // A newly kept store may sort past the first three (closed ones sink): open the section so it never vanishes.
  const hearts = {
    ...favourites,
    toggle: (storeId: string) => {
      if (!favourites.storeIds.includes(storeId) && favourites.storeIds.length >= MINE_SHOWN)
        setShowAll(true);
      return favourites.toggle(storeId);
    },
  };
  const heart = (store: { id: string; name: string }) =>
    favourites.on && <FavouriteButton store={store} favourites={hearts} />;
  const held = holding > 0 && (
    <div className="mb-6" aria-busy aria-label="Loading My restaurants">
      <h2 className="eyebrow mb-3 text-muted">My restaurants</h2>
      <div className="space-y-3">
        {Array.from({ length: Math.min(holding, MINE_SHOWN) }, (_, i) => (
          <StoreCardSkeleton key={i} variant="compact" />
        ))}
        {holding > MINE_SHOWN && <Skeleton className="h-11 w-full rounded-control" />}
      </div>
    </div>
  );
  const clearSearch = () => {
    setSearch(NO_QUERY);
    searchBox.current?.focus();
  };

  // Only on a fresh answer: leaving on a saved one would drop the refresh, and the saved list would never learn of a
  // second store.
  // A platform notice keeps the one-store list on screen: the store page has no banner, so the notice would be lost.
  if (stores?.length === 1 && updatedAt !== null && !banner?.length)
    return <Navigate to={`/s/${stores[0]!.slug}`} replace />;

  return (
    <div className="pb-6">
      <HomeHero />
      {/* The platform's notices (P7-B.4): text only, nothing to open. */}
      {banner && <StoreBanner slides={banner} />}
      <div className="mt-5">
        {isLoading ? (
          <>
            {held}
            <div className="space-y-3" aria-busy aria-label="Loading stores">
              {[0, 1, 2].map((i) => (
                <StoreCardSkeleton key={i} variant="compact" />
              ))}
            </div>
          </>
        ) : error && !stores?.length ? (
          <ErrorState
            compact
            title="Unable to load the stores."
            message={error.message}
            onRetry={retry}
            unreachable={error.isUnreachable}
          />
        ) : stores && stores.length === 0 ? (
          <EmptyState
            icon={StoreIcon}
            title="No stores are open for ordering."
            description="Check back in a little while."
          />
        ) : (
          stores && (
            <>
              {/* Saved copy shown, refresh failed: keep it, but say so. */}
              {error && (
                <ErrorState
                  compact
                  className="mb-3"
                  title="Showing saved stores"
                  message="We couldn't refresh them just now."
                  retryLabel="Retry"
                  onRetry={retry}
                  unreachable={error.isUnreachable}
                />
              )}
              {searchable && (
                <div className="mb-4 flex items-end gap-1">
                  <Input
                    ref={searchBox}
                    label="Search restaurants"
                    type="search"
                    enterKeyHint="search"
                    placeholder="Name, area or cuisine"
                    value={q}
                    maxLength={60}
                    onChange={(e) => setSearch({ q: e.target.value })}
                    className="min-w-0 flex-1 [&_input::-webkit-search-cancel-button]:hidden"
                  />
                  {q && (
                    <IconButton
                      label="Clear search"
                      className="mb-0.5"
                      onClick={clearSearch}
                      icon={<X className="h-5 w-5" aria-hidden />}
                    />
                  )}
                </div>
              )}
              {searchable && (
                <p role="status" className="sr-only">
                  {matches ? `${matches.length} found` : ''}
                </p>
              )}
              {matches?.length === 0 && (
                <EmptyState
                  icon={SearchX}
                  title={`No restaurants match '${query.trim()}'`}
                  action={
                    <Button variant="secondary" onClick={clearSearch}>
                      Clear
                    </Button>
                  }
                />
              )}
              {matches && (
                <ul className="space-y-3">
                  {matches.map(({ store, highlight }, i) => (
                    <li key={store.id}>
                      <StoreCard
                        variant="compact"
                        store={store}
                        tags={labelsOf(store.tags)}
                        highlight={highlight}
                        priority={i === 0}
                        action={heart(store)}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {!matches && held}
              {!matches && !held && favourites.loadError && (
                <ErrorState
                  compact
                  className="mb-6"
                  title="Unable to load My restaurants."
                  message={favourites.loadError.message}
                  code={favourites.loadError.code}
                  onRetry={favourites.retry}
                  unreachable={favourites.loadError.isUnreachable}
                />
              )}
              {!matches && sections[0]?.kind !== 'mine' && nearRow}
              {(matches ? [] : sections).map((section, g) => {
                const mine = section.kind === 'mine';
                // Stores without an area need a heading only when they would read as part of a section above.
                const title =
                  section.kind === 'mine'
                    ? 'My restaurants'
                    : section.kind === 'near'
                      ? 'Near you'
                      : (section.area ?? (leading ? 'More restaurants' : null));
                const shown: (StoreSummary | RankedStore)[] = section.stores.slice(
                  0,
                  mine && !showAll ? MINE_SHOWN : undefined,
                );
                return (
                  <Fragment
                    key={
                      section.kind === 'area'
                        ? `area:${JSON.stringify(section.area)}`
                        : section.kind
                    }
                  >
                    <section className={g > 0 ? 'mt-6' : undefined}>
                      {title && (
                        <h2
                          ref={
                            mine ? mineHeading : section.kind === 'near' ? nearHeading : undefined
                          }
                          tabIndex={section.kind === 'area' ? undefined : -1}
                          className="eyebrow mb-3 text-muted focus:outline-none"
                        >
                          {title}
                        </h2>
                      )}
                      <ul ref={mine ? mineList : undefined} className="space-y-3">
                        {shown.map((store, i) => (
                          <li key={store.id}>
                            <StoreCard
                              variant="compact"
                              store={store}
                              tags={labelsOf(store.tags)}
                              reason={'distanceKm' in store ? reasonLine(store) : undefined}
                              priority={g === 0 && i === 0}
                              action={heart(store)}
                            />
                          </li>
                        ))}
                      </ul>
                      {mine && !showAll && section.stores.length > MINE_SHOWN && (
                        <Button
                          variant="secondary"
                          fullWidth
                          className="mt-3"
                          onClick={() => {
                            setShowAll(true);
                            focusAfter.current = 'more';
                          }}
                        >
                          Show all ({section.stores.length})
                        </Button>
                      )}
                    </section>
                    {mine && <div className="mt-6">{nearRow}</div>}
                  </Fragment>
                );
              })}
            </>
          )
        )}
      </div>
      <PoliciesLink />
    </div>
  );
}
