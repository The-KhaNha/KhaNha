import { cn } from '../lib/cn';
import { LazyGroup } from '../components/LazyGroup';
import { CARD_GROUP, chunked } from '../lib/chunked';
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Clock, History, UtensilsCrossed } from 'lucide-react';
import type { MenuItem } from '../types/api';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { FoodCard, FoodCardSkeleton } from '../components/FoodCard';
import { FoodPhotoGate } from '../components/FoodPhoto';
import { OpenPill } from '../components/OpenPill';
import { PopularRail, PopularRailSkeleton } from '../components/PopularRail';
import { Skeleton } from '../components/Skeleton';
import { StoreBanner } from '../components/StoreBanner';
import { CategoryChips, type MenuSection } from '../features/menu/CategoryChips';
import { AddToCartProvider } from '../features/cart/AddToCart';
import { ItemDetailSheet } from '../features/menu/ItemDetailSheet';
import { useUsuals } from '../features/menu/useUsuals';
import { usualItems, usualHint } from '../features/menu/usualsRules';
import { useStoreMenu } from '../features/stores/useStoreMenu';
import { WhatsAppAsk } from '../features/whatsapp/WhatsAppAsk';
import { NotFoundPage } from './NotFound';
import { formatPrepRange } from '../lib/format';
import { LCP_IMAGE_PROPS } from '../lib/photo';
import { useSharperPhoto } from '../lib/useSharperPhoto';
import { useImagePainted } from '../lib/useImagePainted';
import { scrollBehavior } from '../lib/useReducedMotion';
import { StoreTimeZoneProvider } from '../lib/storeTimeZone';

/** Longest the food photos wait for the cover before loading anyway (a stalled cover must not hide the food). */
const COVER_MAX_WAIT_MS = 2000;

interface Section extends MenuSection {
  items: MenuItem[];
}

/** Everything pinned above the menu: TopBar (56px) + category bar (69px) + a gap. */
const STICKY_HEIGHT = 125;
const SCROLL_OFFSET = STICKY_HEIGHT + 14;
// The rails' ids carry a ":", which slugify never yields, so a category named "Popular" or "Usuals" keeps its own.
const POPULAR_ID = 'rail:popular';
const USUALS_ID = 'rail:usuals';

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

export function MenuPage() {
  const { storeSlug = '' } = useParams();
  const { menu, isLoading, error, retry } = useStoreMenu(storeSlug);
  // After the menu (it needs the store's id), and never in its way.
  const { usuals, isLoading: usualsLoading, active: usualsSlot } = useUsuals(menu?.store.id);
  const { ref: coverRef, painted: coverPainted } = useImagePainted(COVER_MAX_WAIT_MS);
  // The cover shows its 400px file first, the page's fastest large paint, and sharpens in the background.
  const { src: coverSrc, attach: sharpenCover } = useSharperPhoto(menu?.store.imageUrl ?? null);
  const attachCover = useCallback(
    (img: HTMLImageElement | null) => {
      coverRef(img);
      sharpenCover(img);
    },
    [coverRef, sharpenCover],
  );
  // A cover that fails to load is taken out: the card's own surface shows, not the broken-image box.
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const [selected, setSelected] = useState<MenuItem | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const closeSheet = useCallback(() => setSelected(null), []);
  // ?item=<id> opens that item once: the WhatsApp bot's link for one whose options are chosen here (P7-B.3c). Adjusted
  // during render; an unknown or sold-out id just shows the menu.
  const linkedItem = useSearchParams()[0].get('item');
  const [openedLink, setOpenedLink] = useState<string | null>(null);
  if (linkedItem && menu && linkedItem !== openedLink) {
    const found = menu.categories.flatMap((c) => c.items).find((item) => item.id === linkedItem);
    // Marked opened only once found, so a refreshed menu that gains the item can still open it.
    if (found) {
      setOpenedLink(linkedItem);
      setSelected(found);
    }
  }
  // A slide names an item by id; one missing from this menu (an older saved copy) opens nothing.
  const openItem = useCallback(
    (id: string) => {
      const found = menu?.categories.flatMap((c) => c.items).find((item) => item.id === id);
      if (found) setSelected(found);
    },
    [menu],
  );

  const sections = useMemo<Section[]>(() => {
    if (!menu) return [];
    // With the usuals slot, Popular is drawn in that slot instead (the customer's usuals, else Popular): one rail
    // whose space is held from the first paint, so nothing below moves when the usuals answer (the user, 25 Dec).
    const popular: Section[] =
      menu.popular.length && !usualsSlot
        ? [{ id: POPULAR_ID, name: 'Popular', items: menu.popular, isPopular: true }]
        : [];
    return [
      ...popular,
      ...menu.categories.map((c) => ({ id: slugify(c.name), name: c.name, items: c.items })),
    ];
  }, [menu, usualsSlot]);

  useEffect(() => {
    if (sections.length === 0) return;
    const onScroll = () => {
      setScrolled(window.scrollY > 8);
      // At the very bottom the last section may be too short to reach the offset,
      // so pin it as active instead of leaving the previous chip highlighted.
      const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 24;
      if (atBottom) {
        setActiveId(sections[sections.length - 1]?.id ?? null);
        return;
      }
      let current = sections[0]?.id ?? null;
      for (const section of sections) {
        const el = document.getElementById(`section-${section.id}`);
        if (el && el.getBoundingClientRect().top - SCROLL_OFFSET <= 1) current = section.id;
      }
      setActiveId(current);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [sections]);

  function scrollToSection(id: string) {
    const el = document.getElementById(`section-${id}`);
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - SCROLL_OFFSET;
    window.scrollTo({ top, behavior: scrollBehavior() });
  }

  if (isLoading) return <MenuSkeleton />;

  // No such store: a retry cannot fix it, so the 404 page, as on the store's own page.
  if (error?.status === 404 && !menu) return <NotFoundPage />;
  if (error && !menu) {
    return (
      <ErrorState
        title="Unable to load the menu."
        message={error.message}
        onRetry={retry}
        unreachable={error.isUnreachable}
      />
    );
  }

  if (!menu) return null;
  const { store } = menu;
  const usual = usualItems(menu, usuals);

  // Counts card groups as they render, so only the first two (on screen at load) mount at once.
  let groupsBefore = 0;
  return (
    // The storefront header paints at once (it holds the page's largest paint); only the lists below fade in.
    <StoreTimeZoneProvider value={store.timezone}>
      <AddToCartProvider store={store} rules={menu.rules}>
        {/* The saved menu stays usable when a refresh fails; say so instead of hiding it (checkout re-checks stock). */}
        {error && (
          <ErrorState
            compact
            className="mt-4"
            title="Showing your saved menu"
            message="We couldn't refresh it just now."
            retryLabel="Retry"
            onRetry={retry}
            unreachable={error.isUnreachable}
          />
        )}
        {/* Storefront header: name + tagline live on the photo so food appears sooner. */}
        <section className="pt-4">
          {/* In-flow pills and title, and no overflow clip, so enlarged text makes the cover taller instead of stacking
            the title under the pills (the photo and scrim carry the rounding). */}
          <div className="relative flex aspect-[21/9] flex-col justify-between rounded-card bg-surface-2 shadow-card">
            {coverSrc && coverSrc !== brokenCover && (
              <img
                ref={attachCover}
                src={coverSrc}
                {...LCP_IMAGE_PROPS}
                alt=""
                onError={() => setBrokenCover(coverSrc)}
                className="absolute inset-0 h-full w-full rounded-card object-cover"
              />
            )}
            <div
              aria-hidden
              className="absolute inset-x-0 bottom-0 h-[72%] rounded-b-card store-scrim"
            />
            <div className="relative flex flex-wrap items-start justify-between gap-2 p-3">
              <OpenPill state={store.openState} label={store.openLabel} />
              <span className="inline-flex h-9 items-center gap-1.5 rounded-full bg-surface/92 px-3 text-caption font-semibold text-ink shadow-sm backdrop-blur-md">
                <Clock className="h-4 w-4 text-brand-600" strokeWidth={2.5} aria-hidden />
                {formatPrepRange(store.prepTimeMinMinutes, store.prepTimeMaxMinutes)}
              </span>
            </div>
            <div className="relative px-4 pb-4 text-white">
              <h1 className="text-title font-extrabold leading-[1.15]">{store.name}</h1>
              <p className="mt-0.5 text-sm font-semibold text-white">{store.tagline}</p>
            </div>
          </div>
        </section>

        {/* Its photos wait for the cover like the menu's (one eager image, and only after the largest paint). */}
        {menu.banner && (
          <FoodPhotoGate held={Boolean(store.imageUrl) && !coverPainted}>
            <StoreBanner slides={menu.banner} onOpenItem={openItem} />
          </FoodPhotoGate>
        )}

        {/* Not wrapped in a div on purpose: a sticky element can only travel inside its
          parent's box, so its parent has to be this full-height page column. */}
        <CategoryChips
          sections={sections}
          activeId={activeId}
          onSelect={scrollToSection}
          scrolled={scrolled}
        />

        {/* Food photos wait until the cover (the page's largest paint) is on screen, so it gets the bandwidth first. */}
        <FoodPhotoGate held={Boolean(store.imageUrl) && !coverPainted}>
          <div className="animate-fade-up">
            {sections.length === 0 && (
              <EmptyState
                icon={UtensilsCrossed}
                title="Nothing on the menu right now."
                description="The kitchen is updating it. Check back in a little while."
              />
            )}
            {usualsSlot &&
              // The skeleton holds the slot only where Popular can fill it: at a café with no Popular items, a customer
              // with no usuals (or a failed load) would see it vanish and the menu jump up (the user, 25 Dec).
              (usualsLoading ? (
                menu.popular.length > 0 && <PopularRailSkeleton hint />
              ) : usual.length > 0 ? (
                <PopularRail
                  id={USUALS_ID}
                  title="Your usuals"
                  icon={History}
                  items={usual}
                  hint={(item) => usualHint(usuals, item.id)}
                  onOpen={setSelected}
                />
              ) : (
                menu.popular.length > 0 && (
                  <PopularRail id={POPULAR_ID} items={menu.popular} onOpen={setSelected} />
                )
              ))}
            {sections.map((section) =>
              section.isPopular ? (
                <PopularRail
                  key={section.id}
                  id={section.id}
                  items={section.items}
                  onOpen={setSelected}
                />
              ) : (
                <section
                  key={section.id}
                  id={`section-${section.id}`}
                  aria-labelledby={`heading-${section.id}`}
                  className="pt-6"
                >
                  <h2 id={`heading-${section.id}`} className="eyebrow mb-3 text-muted">
                    {section.name}
                  </h2>
                  {/* A menu can hold 500 items (MENU_ITEMS_MAX): a group of cards off screen skips style, layout and
                    paint, so an Add tap redraws what is visible (about 60 ms at 500 items, as at 14, against 200+
                    without), and one category of hundreds skips as well as many small ones. Groups, not cards or
                    sections: WebKit could not scroll a contained card, or a group inside a contained section, into
                    view to tap it. The containment clips paint to the group, so it reaches out to the side and 40px
                    below the last card (-mx/px, pb/-mb; the hover shadow reaches 42px down). The size stands in until
                    the group is first drawn, then `auto` keeps the real one; rem, so it scales with the text. */}
                  {chunked(section.items, CARD_GROUP).map((group, at) => (
                    <LazyGroup
                      // By place, not by first item: an archived item would otherwise re-key every later group and
                      // remount its cards, losing their remembered sizes.
                      key={at}
                      // The first two groups of the menu are on screen at load: mounted at once.
                      eager={groupsBefore++ < 2}
                      placeholderClassName="md:col-span-2 [height:calc(var(--cards)*9.25rem)] md:[height:calc(var(--cards)*4.625rem)]"
                      className={cn(
                        // pt-2/-mt-2: room above the first card for its hover lift and shadow (paint is clipped here).
                        '-mx-4 -mb-10 space-y-3 px-4 pt-2 pb-10 md:-mx-6 md:grid md:grid-cols-2 md:gap-3 md:space-y-0 md:px-6 [content-visibility:auto]',
                        at > 0 ? 'mt-1' : '-mt-2',
                        // A card's row is ~9.25rem: one per row on a phone, two from md.
                        '[contain-intrinsic-size:auto_calc(var(--cards)*9.25rem)] md:[contain-intrinsic-size:auto_calc(var(--cards)*4.625rem)]',
                      )}
                      style={{ '--cards': group.length } as CSSProperties}
                    >
                      {() =>
                        group.map((item) => (
                          <FoodCard key={item.id} item={item} onOpen={setSelected} />
                        ))
                      }
                    </LazyGroup>
                  ))}
                </section>
              ),
            )}
          </div>
        </FoodPhotoGate>

        {/* Below the menu: the cover above is the page's largest paint, and ordering comes first. */}
        <WhatsAppAsk
          storeId={store.id}
          number={store.whatsapp?.number ?? null}
          shared={store.whatsapp?.shared}
          className="mt-8"
        />

        <ItemDetailSheet item={selected} onClose={closeSheet} groups={menu.modifierGroups} />
      </AddToCartProvider>
    </StoreTimeZoneProvider>
  );
}

function MenuSkeleton() {
  return (
    <div className="pt-4" aria-busy aria-label="Loading menu">
      <Skeleton className="aspect-[21/9] w-full rounded-card" />
      <div className="mt-3 flex gap-2 py-3">
        <Skeleton className="h-11 w-20" round />
        <Skeleton className="h-11 w-24" round />
        <Skeleton className="h-11 w-20" round />
        <Skeleton className="h-11 w-28" round />
      </div>
      <PopularRailSkeleton />
      <Skeleton className="mt-6 h-3 w-16" />
      <div className="mt-3 space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0">
        {Array.from({ length: 4 }, (_, i) => (
          <FoodCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
