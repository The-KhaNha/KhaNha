import { ArrowRight, ChevronRight, Clock, Star } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Store, StoreRating, StoreSummary } from '../types/api';
import type { Range } from '../features/stores/storeRules';
import { cn } from '../lib/cn';
import { formatPrepRange } from '../lib/format';
import { LCP_IMAGE_PROPS } from '../lib/photo';
import { useSharperPhoto } from '../lib/useSharperPhoto';
import { ButtonLink } from './Button';
import { Card, cardClasses } from './Card';
import { OpenPill } from './OpenPill';
import { Skeleton } from './Skeleton';

// `action`: a control for the store (the heart). Beside a compact row's link, never inside it.
type StoreCardProps = { className?: string; action?: ReactNode } & (
  | { variant?: 'full'; store: Store }
  // `priority`: the first card on a list, whose photo is the page's largest paint (eager, the rest lazy).
  // `to`: where the row goes (default the store's page; `/manage` points it at the store's management).
  // `tags`: the cuisine labels, on one line. `highlight`: the parts of the name and area a search matched.
  | {
      variant: 'compact';
      store: StoreSummary;
      priority?: boolean;
      to?: string;
      tags?: string[];
      highlight?: { name: Range[]; area: Range[] };
      /** Why the card is where it is ("400 m away", Near you). */
      reason?: string;
    }
);

/** `text` with the given ranges in `<mark>`. */
function Marked({ text, ranges = [] }: { text: string; ranges?: Range[] }) {
  return (
    <>
      {ranges.map(([start, end], i) => (
        <Fragment key={start}>
          {text.slice(ranges[i - 1]?.[1] ?? 0, start)}
          <mark className="rounded-sm bg-brand-100 text-ink">{text.slice(start, end)}</mark>
        </Fragment>
      ))}
      {text.slice(ranges.at(-1)?.[1] ?? 0)}
    </>
  );
}

/** "4.3 ★ (120)": nothing while the café has too few ratings. */
function Rating({ rating, className }: { rating: StoreRating | null; className?: string }) {
  // Not `=== null`: a list saved or mocked without the field reads as no rating.
  if (!rating) return null;
  return (
    <p className={cn('text-sm font-semibold tabular-nums', className)}>
      <span className="sr-only">
        Rated {rating.value.toFixed(1)} out of 5 from {rating.count} ratings
      </span>
      <span aria-hidden className="inline-flex items-center gap-1">
        {rating.value.toFixed(1)}
        <Star className="h-3.5 w-3.5 fill-gold-500 text-gold-500" />
        <span className="font-normal text-muted">({rating.count})</span>
      </span>
    </p>
  );
}

/**
 * `full`: the store page's card, over the paprika field so the storefront photo becomes the hunger cue.
 * `compact`: one row of the store list, a link to the store's page with the `action` beside it.
 */
export function StoreCard(props: StoreCardProps) {
  // The 400px file first; the store page's wide photo sharpens in the background (lib/useSharperPhoto.ts).
  const { src, attach } = useSharperPhoto(props.store.imageUrl ?? null);
  // A photo that fails to load is taken out: the card's own surface shows, not the broken-image box (as Menu's cover).
  const [broken, setBroken] = useState<string | null>(null);
  const photo = src === broken ? null : src;
  if (props.variant === 'compact') {
    const { store, priority = false, className, to = `/s/${store.slug}`, action } = props;
    const { tags = [], highlight, reason } = props;
    return (
      <div
        className={cn(
          cardClasses('flex flex-wrap items-center has-[a:active]:bg-surface-2', 'tile'),
          className,
        )}
      >
        <Link
          to={to}
          // Wraps at large text: the rem-sized photo and chevron once squeezed the name to 0px at 200%.
          className="flex min-h-11 min-w-0 flex-1 basis-0 flex-wrap items-center gap-3 rounded-tile p-3"
        >
          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-surface-2">
            {photo && (
              <img
                ref={attach}
                src={photo}
                onError={() => setBroken(photo)}
                {...(priority ? LCP_IMAGE_PROPS : { loading: 'lazy', decoding: 'async' })}
                alt=""
                className="h-full w-full object-cover"
              />
            )}
          </div>
          <div className="min-w-0 flex-1 basis-32">
            <h3 className="truncate text-base font-extrabold leading-tight">
              <Marked text={store.name} ranges={highlight?.name} />
            </h3>
            {store.area && (
              <p className="mt-0.5 truncate text-sm text-muted">
                <Marked text={store.area} ranges={highlight?.area} />
              </p>
            )}
            {tags.length > 0 && (
              <p className="mt-0.5 truncate text-caption text-muted">{tags.join(' · ')}</p>
            )}
            {reason && <p className="mt-0.5 truncate text-caption font-semibold">{reason}</p>}
            <Rating rating={store.rating} className="mt-0.5" />
            <OpenPill
              state={store.openState}
              label={store.openLabel}
              className="mt-2 border border-line/70"
            />
          </div>
          {/* The action stands where the chevron would: a phone's row has room for one of them. */}
          {!action && <ChevronRight className="h-5 w-5 shrink-0 text-muted" aria-hidden />}
        </Link>
        {action}
      </div>
    );
  }
  const { store, className, action } = props;
  return (
    <Card
      as="section"
      padding="none"
      // No entrance fade: the cover is the page's largest paint, which an animating opacity would delay.
      className={cn('overflow-hidden', className)}
    >
      <div className="relative aspect-[16/9] bg-surface-2">
        {photo && (
          <img
            ref={attach}
            src={photo}
            onError={() => setBroken(photo)}
            {...LCP_IMAGE_PROPS}
            alt={`${store.name} storefront`}
            className="h-full w-full object-cover"
          />
        )}
        <OpenPill
          state={store.openState}
          label={store.openLabel}
          className="absolute left-4 top-4 max-w-[calc(100%-2rem)]"
        />
      </div>
      <div className="p-5">
        <div className="flex flex-wrap items-start">
          <h2 className="min-w-0 flex-1 basis-40 text-2xl font-extrabold leading-tight wrap-anywhere">
            {store.name}
          </h2>
          {action}
        </div>
        <p className="mt-1 text-body text-muted">{store.tagline}</p>
        <Rating rating={store.rating} className="mt-2" />
        <div className="mt-4 inline-flex h-9 items-center gap-2 rounded-full bg-brand-50 pl-1.5 pr-3.5 text-sm font-semibold text-brand-600">
          <span className="grid h-6 w-6 place-items-center rounded-full bg-surface text-brand-600">
            <Clock className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
          </span>
          Ready in {formatPrepRange(store.prepTimeMinMinutes, store.prepTimeMaxMinutes)}
        </div>
        <ButtonLink
          to={`/s/${store.slug}/menu`}
          size="lg"
          fullWidth
          className="mt-5"
          iconRight={<ArrowRight className="h-5 w-5" aria-hidden />}
        >
          View Menu
        </ButtonLink>
      </div>
    </Card>
  );
}

export function StoreCardSkeleton({
  className,
  variant = 'full',
}: {
  className?: string;
  variant?: 'full' | 'compact';
}) {
  if (variant === 'compact') {
    return (
      <Card padding="sm" className={cn('flex items-center gap-3', className)}>
        <Skeleton className="h-20 w-20 shrink-0" />
        <div className="flex-1">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="mt-2 h-4 w-24" />
          <Skeleton className="mt-2 h-6 w-28" round />
        </div>
      </Card>
    );
  }
  return (
    <Card padding="none" className={cn('overflow-hidden', className)}>
      <Skeleton className="aspect-[16/9] w-full rounded-none" />
      <div className="p-5">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="mt-2.5 h-4 w-56" />
        <Skeleton className="mt-4 h-9 w-44" round />
        <Skeleton className="mt-5 h-14 w-full rounded-control" />
      </div>
    </Card>
  );
}
