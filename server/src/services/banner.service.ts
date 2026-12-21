import {
  AUTO_SLIDES,
  SLIDE_ITEMS_MAX,
  buildBanner,
  type BannerSlide,
  type BannerSource,
  type PostedKind,
  type PostedSource,
} from '../domain/banner';
import { lateCloseToday } from '../domain/schedule';
import type { Tables } from '../types/database';
import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import type { StoreWithBrand } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';
import { isEnabled } from './flags.service';
import { computeOpenState, getSchedule } from './schedule.service';
import { getSettings } from './settings.service';

/** Most posted slides a banner reads: the top of max_active_announcements' range (its check: 1–10). */
const POSTED_MAX = 10;
/** Most upcoming pre-order runs a banner reads: the top of max_banner_slides' range (its check: 1–8). */
const RUNS_MAX = 8;
const PLATFORM_KEY = 'banner:platform';
// A unit conversion, not a tunable duration (check:durations looks for the latter).
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** new_item_days' top (its check: 1–30): an item older than that is never new, whatever the setting. */
const NEW_ITEM_DAYS_MAX = 30;

/** Posted slides not yet ended, in the café's order: a store's, or the platform's with `storeId` null. */
async function loadPosted(storeId: string | null, now: Date): Promise<PostedSource[]> {
  let query = supabaseAdmin
    .from('announcements')
    .select('id, kind, title, body, image_url, menu_item_id, starts_at, ends_at')
    .is('deleted_at', null)
    .or(`ends_at.is.null,ends_at.gt.${now.toISOString()}`);
  query = storeId === null ? query.is('store_id', null) : query.eq('store_id', storeId);
  const { data } = await query
    .order('position')
    .order('created_at')
    .limit(POSTED_MAX)
    .throwOnError();
  return data.map((row) => ({
    id: row.id,
    kind: row.kind as PostedKind,
    title: row.title,
    body: row.body,
    imageUrl: row.image_url,
    menuItemId: row.menu_item_id,
    startsAt: new Date(row.starts_at),
    endsAt: row.ends_at ? new Date(row.ends_at) : null,
  }));
}

/** The store's pre-order runs still taking orders or yet to open, soonest first. */
async function loadRuns(storeId: string, now: Date): Promise<BannerSource['runs']> {
  const { data } = await supabaseAdmin
    .from('order_window_runs')
    .select('id, opens_at, cutoff_at, pickup_from, order_windows!inner (name, deleted_at)')
    .eq('store_id', storeId)
    .eq('skipped', false)
    .is('closed_at', null)
    .is('order_windows.deleted_at', null)
    .gt('cutoff_at', now.toISOString())
    .order('opens_at')
    .limit(RUNS_MAX)
    .throwOnError();
  return data.map((run) => ({
    id: run.id,
    name: run.order_windows.name,
    opensAt: new Date(run.opens_at),
    cutoffAt: new Date(run.cutoff_at),
    pickupFrom: new Date(run.pickup_from),
  }));
}

/**
 * Everything the store's banner is built from, loaded with its menu (`rows`: the live items) and cached with it. An
 * item that is not on the menu any more (archived) is never named or opened.
 */
export async function loadBannerSource(
  store: StoreWithBrand,
  rows: Pick<Tables<'menu_items'>, 'id' | 'name' | 'created_at'>[],
): Promise<BannerSource> {
  const now = new Date();
  const autoOff = store.banner_auto_off;
  const names = new Map(rows.map((row) => [row.id, row.name]));
  const trendingOn = !autoOff.includes('TRENDING');
  const [posted, runs, settings] = await Promise.all([
    loadPosted(store.id, now),
    loadRuns(store.id, now),
    getSettings(),
  ]);
  const trending = trendingOn
    ? (
        await supabaseAdmin
          .rpc('trending_items', {
            p_store_id: store.id,
            p_since: new Date(
              now.getTime() - settings.trending_window_minutes * MINUTE_MS,
            ).toISOString(),
            p_min_orders: settings.trending_min_orders,
            // trending_items skips archived items, so the first SLIDE_ITEMS_MAX are all on the menu.
            p_limit: SLIDE_ITEMS_MAX,
          })
          .throwOnError()
      ).data
        .flatMap((row) => {
          const name = names.get(row.menu_item_id);
          return name === undefined ? [] : [{ id: row.menu_item_id, name }];
        })
        .slice(0, SLIDE_ITEMS_MAX)
    : [];
  const oldest = now.getTime() - NEW_ITEM_DAYS_MAX * DAY_MS;
  const newItems = rows
    .flatMap((row) =>
      row.created_at && Date.parse(row.created_at) > oldest
        ? [{ id: row.id, name: row.name, createdAt: new Date(row.created_at) }]
        : [],
    )
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, SLIDE_ITEMS_MAX);
  return {
    posted: posted.map((p) => ({
      ...p,
      menuItemId: p.menuItemId && names.has(p.menuItemId) ? p.menuItemId : null,
    })),
    runs,
    newItems,
    trending,
    autoOff: autoOff.filter((name) => (AUTO_SLIDES as readonly string[]).includes(name)),
  };
}

/** The store's banner at this moment, or undefined while the `announcements` flag is off (the field is left out). */
export async function storeBanner(
  store: StoreWithBrand,
  source: BannerSource,
): Promise<BannerSlide[] | undefined> {
  const [on, preordersLive, settings, schedule] = await Promise.all([
    isEnabled('announcements', { storeId: store.id }),
    isEnabled('order_windows', { storeId: store.id }),
    getSettings(),
    getSchedule(store.id),
  ]);
  if (!on) return undefined;
  const now = new Date();
  return buildBanner(source, {
    now,
    timeZone: store.timezone,
    open: computeOpenState(store, schedule, now),
    lateCloseAt: lateCloseToday(schedule.hours, schedule.exceptions, store.timezone, now),
    newItemDays: settings.new_item_days,
    maxSlides: settings.max_banner_slides,
    preordersLive,
  });
}

/** The platform's notices for the store list, or undefined while the flag is off. Cached under `banner:platform`. */
export async function platformBanner(): Promise<BannerSlide[] | undefined> {
  if (!(await isEnabled('announcements', {}))) return undefined;
  const [posted, settings] = await Promise.all([
    cached(PLATFORM_KEY, PUBLIC_READ_TTL_MS, () => loadPosted(null, new Date())),
    getSettings(),
  ]);
  const now = new Date();
  return buildBanner(
    { posted, runs: [], newItems: [], trending: [], autoOff: AUTO_SLIDES },
    {
      now,
      timeZone: 'UTC',
      open: { state: 'OPEN', nextChangeAt: null, label: null },
      lateCloseAt: null,
      newItemDays: 0,
      maxSlides: settings.max_banner_slides,
      preordersLive: false,
    },
  );
}

/** Drops the platform's cached notices: an admin posted, changed or removed one. */
export function invalidatePlatformBanner(): void {
  invalidate(PLATFORM_KEY);
}
