// The store banner (P7-B.4): a pure function of what the store keeps and the clock. The menu's cache holds the source
// (posted slides not yet ended, upcoming pre-order runs, the newest and the trending items); the slides are built from
// it on every read, so a slide appears at its start and goes at its end whatever the cache's age.
import type { BannerSlideDto, BannerSlideKind } from '../types/api';
import { describeWhen, localTime, type OpenState } from './schedule';

/** The slides a café posts (announcements.kind). */
export const POSTED_KINDS = [
  'SPECIAL',
  'HOLIDAY',
  'ANNOUNCEMENT',
  'PROMOTION',
] as const satisfies BannerSlideKind[];
export type PostedKind = (typeof POSTED_KINDS)[number];

/** The slides worked out from data; a café switches each off in stores.banner_auto_off (its check holds the same). */
export const AUTO_SLIDES = [
  'CLOSING_SOON',
  'OPEN_LATE',
  'PREORDER',
  'NEW',
  'TRENDING',
] as const satisfies BannerSlideKind[];
export type AutoSlide = (typeof AUTO_SLIDES)[number];

export type SlideKind = BannerSlideKind;

/**
 * Longest the menu (and so the trending slide) is cached while trending is on (docs/CONFIGURATION.md, platform
 * constant): an order leaving the trending window changes the slide with no write to drop the cache.
 */
export const TRENDING_MAX_AGE_MS = 60 * 1000;
/** Most items a trending or new slide names (docs/CONFIGURATION.md, platform constant). */
export const SLIDE_ITEMS_MAX = 3;

export interface PostedSource {
  id: string;
  kind: PostedKind;
  title: string;
  body: string | null;
  imageUrl: string | null;
  /** Only an item on the store's current menu; null otherwise. */
  menuItemId: string | null;
  startsAt: Date;
  endsAt: Date | null;
}

export interface RunSource {
  id: string;
  name: string;
  opensAt: Date;
  cutoffAt: Date;
  pickupFrom: Date;
}

export interface ItemSource {
  id: string;
  name: string;
}

/** What the menu's cache keeps for the banner. Posted slides are in the café's order, runs by opening, items newest first. */
export interface BannerSource {
  posted: PostedSource[];
  runs: RunSource[];
  newItems: (ItemSource & { createdAt: Date })[];
  trending: ItemSource[];
  autoOff: readonly string[];
}

export interface BannerContext {
  now: Date;
  timeZone: string;
  open: OpenState;
  /** lateCloseToday(): when today's late special hours end. */
  lateCloseAt: Date | null;
  newItemDays: number;
  maxSlides: number;
  /** The `order_windows` flag: a customer cannot order a pre-order while it is off, so none is advertised. */
  preordersLive: boolean;
}

export type BannerSlide = BannerSlideDto;

// A unit conversion, not a tunable duration (check:durations looks for the latter).
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const slide = (
  id: string,
  kind: SlideKind,
  title: string,
  extra: Partial<Omit<BannerSlide, 'id' | 'kind' | 'title'>> = {},
): BannerSlide => ({
  id,
  kind,
  title,
  body: null,
  imageUrl: null,
  menuItemId: null,
  orderWindowRunId: null,
  ...extra,
});

const named = (items: ItemSource[]) =>
  items
    .slice(0, SLIDE_ITEMS_MAX)
    .map((item) => item.name)
    .join(', ');

/**
 * The slides live at `now`, in display order: the urgent ones (closes soon, pre-orders open, open late today), then the
 * posted ones in the café's order, then trending and new; at most `maxSlides`.
 */
export function buildBanner(source: BannerSource, ctx: BannerContext): BannerSlide[] {
  const { now, timeZone } = ctx;
  const nowMs = now.getTime();
  const on = (kind: AutoSlide) => !source.autoOff.includes(kind);
  const urgent: BannerSlide[] = [];

  if (on('CLOSING_SOON') && ctx.open.state === 'CLOSING_SOON' && ctx.open.nextChangeAt) {
    const minutes = Math.max(1, Math.ceil((ctx.open.nextChangeAt.getTime() - nowMs) / MINUTE_MS));
    urgent.push(slide('auto:CLOSING_SOON', 'CLOSING_SOON', `Last orders in ${minutes} min`));
  }
  if (on('PREORDER') && ctx.preordersLive) {
    for (const run of source.runs) {
      if (run.opensAt.getTime() > nowMs || run.cutoffAt.getTime() <= nowMs) continue;
      urgent.push(
        slide(`run:${run.id}`, 'PREORDER', run.name, {
          body: `Orders close ${describeWhen(run.cutoffAt, now, timeZone)} · pickup ${describeWhen(run.pickupFrom, now, timeZone)}`,
          orderWindowRunId: run.id,
        }),
      );
    }
  }
  // Switched off by hand reads CLOSED with no next change (schedule.ts): no "open till" beside "Closed right now".
  const switchedOff = ctx.open.state === 'CLOSED' && ctx.open.nextChangeAt === null;
  const trading = ctx.open.state !== 'PAUSED' && ctx.open.state !== 'UNAVAILABLE' && !switchedOff;
  if (on('OPEN_LATE') && trading && ctx.lateCloseAt && nowMs < ctx.lateCloseAt.getTime()) {
    // A special-hours close after midnight falls on the next calendar day.
    const day = describeWhen(ctx.lateCloseAt, now, timeZone).startsWith('tomorrow')
      ? 'tomorrow'
      : 'today';
    urgent.push(
      slide(
        'auto:OPEN_LATE',
        'OPEN_LATE',
        `Open till ${localTime(ctx.lateCloseAt, timeZone)} ${day}`,
      ),
    );
  }

  const posted = source.posted
    .filter((p) => p.startsAt.getTime() <= nowMs && (!p.endsAt || nowMs < p.endsAt.getTime()))
    .map((p) =>
      slide(p.id, p.kind, p.title, {
        body: p.body,
        imageUrl: p.imageUrl,
        menuItemId: p.menuItemId,
      }),
    );

  const later: BannerSlide[] = [];
  if (on('TRENDING') && source.trending.length > 0) {
    later.push(
      slide('auto:TRENDING', 'TRENDING', `Trending: ${named(source.trending)}`, {
        menuItemId: source.trending[0]?.id ?? null,
      }),
    );
  }
  const fresh = source.newItems.filter(
    (item) => nowMs - item.createdAt.getTime() < ctx.newItemDays * DAY_MS,
  );
  if (on('NEW') && fresh.length > 0) {
    later.push(
      slide('auto:NEW', 'NEW', `New: ${named(fresh)}`, { menuItemId: fresh[0]?.id ?? null }),
    );
  }

  return [...urgent, ...posted, ...later].slice(0, ctx.maxSlides);
}

/** How long the menu (with its banner source) may be cached: shorter while a trending slide could change. */
export function bannerMaxAge(source: Pick<BannerSource, 'autoOff'>, readTtlMs: number): number {
  return source.autoOff.includes('TRENDING') ? readTtlMs : Math.min(readTtlMs, TRENDING_MAX_AGE_MS);
}
