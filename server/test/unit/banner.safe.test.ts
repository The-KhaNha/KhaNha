// The store banner (P7-B.4, domain/banner.ts) on a fixed clock: each slide's condition at its edges, the order, the
// cap, a switched-off slide, and the cache's age while trending is on.
import { describe, expect, it } from 'vitest';
import {
  TRENDING_MAX_AGE_MS,
  bannerMaxAge,
  buildBanner,
  type BannerContext,
  type BannerSource,
} from '../../src/domain/banner';
import { lateCloseToday, type ScheduleHours } from '../../src/domain/schedule';

// 12:00 IST on Friday 18 December 2026.
const NOW = new Date('2026-12-18T06:30:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const DAY = 24 * 60;

const empty: BannerSource = { posted: [], runs: [], newItems: [], trending: [], autoOff: [] };
const ctx = (over: Partial<BannerContext> = {}): BannerContext => ({
  now: NOW,
  timeZone: 'Asia/Kolkata',
  open: { state: 'OPEN', nextChangeAt: at(120), label: null },
  lateCloseAt: null,
  newItemDays: 7,
  maxSlides: 5,
  preordersLive: true,
  ...over,
});
const posted = (id: string, startsAt = at(-60), endsAt: Date | null = null) => ({
  id,
  kind: 'SPECIAL' as const,
  title: `Special ${id}`,
  body: null,
  imageUrl: null,
  menuItemId: null,
  startsAt,
  endsAt,
});
const run = (id: string, opensAt: Date, cutoffAt: Date) => ({
  id,
  name: 'Ramen night',
  opensAt,
  cutoffAt,
  pickupFrom: at(7 * 60),
});
const kinds = (source: BannerSource, over: Partial<BannerContext> = {}) =>
  buildBanner(source, ctx(over)).map((s) => s.kind);

describe('posted slides', () => {
  it('show from their start up to, not at, their end', () => {
    const source = { ...empty, posted: [posted('a', at(0), at(30))] };
    expect(kinds(source, { now: at(-1) })).toEqual([]);
    expect(kinds(source, { now: at(0) })).toEqual(['SPECIAL']);
    expect(kinds(source, { now: at(29) })).toEqual(['SPECIAL']);
    expect(kinds(source, { now: at(30) })).toEqual([]);
  });

  it('keep the café order and carry their item and photo', () => {
    const source = {
      ...empty,
      posted: [{ ...posted('b'), imageUrl: '/media/b.webp', menuItemId: 'item-b' }, posted('a')],
    };
    const slides = buildBanner(source, ctx());
    expect(slides.map((s) => s.id)).toEqual(['b', 'a']);
    expect(slides[0]).toMatchObject({ imageUrl: '/media/b.webp', menuItemId: 'item-b' });
  });
});

describe('closes soon', () => {
  it('shows the minutes to the last order only while CLOSING_SOON', () => {
    const soon = { state: 'CLOSING_SOON' as const, nextChangeAt: at(19.5), label: null };
    expect(buildBanner(empty, ctx({ open: soon }))[0]?.title).toBe('Last orders in 20 min');
    expect(kinds(empty)).toEqual([]);
    expect(kinds(empty, { open: soon })).toEqual(['CLOSING_SOON']);
  });
});

describe('pre-orders open', () => {
  it('shows a run from its opening up to, not at, its cutoff', () => {
    const source = { ...empty, runs: [run('r', at(0), at(60))] };
    expect(kinds(source, { now: at(-1) })).toEqual([]);
    expect(kinds(source, { now: at(0) })).toEqual(['PREORDER']);
    expect(kinds(source, { now: at(60) })).toEqual([]);
    const [slide] = buildBanner(source, ctx());
    expect(slide).toMatchObject({ id: 'run:r', title: 'Ramen night', orderWindowRunId: 'r' });
    expect(slide?.body).toBe('Orders close at 1:00 PM · pickup at 7:00 PM');
  });

  it('is never shown while customers cannot order a pre-order (the order_windows flag)', () => {
    const source = { ...empty, runs: [run('r', at(-10), at(60))] };
    expect(kinds(source, { preordersLive: false })).toEqual([]);
  });
});

describe('open late today', () => {
  const week: ScheduleHours[] = [1, 2, 3, 4, 5, 6, 7].map((dayOfWeek) => ({
    dayOfWeek,
    opensAt: '08:00',
    closesAt: '20:00',
  }));
  const special = (closesAt: string, startsOn = '2026-12-18') => ({
    startsOn,
    endsOn: startsOn,
    kind: 'SPECIAL_HOURS' as const,
    opensAt: '08:00',
    closesAt,
    label: 'Late hours',
  });

  it('is the special close when it runs later than the usual hours, and not otherwise', () => {
    const late = lateCloseToday(week, [special('23:00')], 'Asia/Kolkata', NOW);
    expect(late?.toISOString()).toBe('2026-12-18T17:30:00.000Z');
    expect(lateCloseToday(week, [special('19:00')], 'Asia/Kolkata', NOW)).toBeNull();
    expect(lateCloseToday(week, [special('20:00')], 'Asia/Kolkata', NOW)).toBeNull();
    expect(lateCloseToday(week, [special('23:00', '2026-12-19')], 'Asia/Kolkata', NOW)).toBeNull();
    expect(lateCloseToday(week, [], 'Asia/Kolkata', NOW)).toBeNull();
    // No weekly hours: always open, so nothing is late.
    expect(lateCloseToday([], [special('23:00')], 'Asia/Kolkata', NOW)).toBeNull();
  });

  it('says "Open till 11:00 PM today" until that time, and nothing while paused', () => {
    const lateCloseAt = new Date('2026-12-18T17:30:00Z');
    expect(buildBanner(empty, ctx({ lateCloseAt }))[0]?.title).toBe('Open till 11:00 PM today');
    expect(kinds(empty, { lateCloseAt, now: lateCloseAt })).toEqual([]);
    const paused = { state: 'PAUSED' as const, nextChangeAt: null, label: 'Paused' };
    expect(kinds(empty, { lateCloseAt, open: paused })).toEqual([]);
    // Staff switched the store off: "Closed right now", so no "open till".
    const off = { state: 'CLOSED' as const, nextChangeAt: null, label: 'Closed right now' };
    expect(kinds(empty, { lateCloseAt, open: off })).toEqual([]);
    // Closed until it opens later today: the late close is still worth showing.
    const later = { state: 'CLOSED' as const, nextChangeAt: at(60), label: null };
    expect(kinds(empty, { lateCloseAt, open: later })).toEqual(['OPEN_LATE']);
  });

  it('names tomorrow when the late close is after midnight', () => {
    const lateCloseAt = new Date('2026-12-18T19:30:00Z'); // 01:00 IST on the 19th
    expect(buildBanner(empty, ctx({ lateCloseAt }))[0]?.title).toBe('Open till 1:00 AM tomorrow');
  });
});

describe('new on the menu', () => {
  it('names items younger than newItemDays, newest first, and never an older one', () => {
    const source = {
      ...empty,
      newItems: [
        { id: 'young', name: 'Mango lassi', createdAt: at(-60) },
        { id: 'edge', name: 'Veg puff', createdAt: at(-7 * DAY) },
      ],
    };
    const slides = buildBanner(source, ctx());
    expect(slides).toHaveLength(1);
    expect(slides[0]).toMatchObject({
      kind: 'NEW',
      title: 'New: Mango lassi',
      menuItemId: 'young',
    });
    expect(kinds(source, { now: at(7 * DAY - 60) })).toEqual([]);
  });
});

describe('order, cap and switches', () => {
  const full: BannerSource = {
    posted: [posted('p1'), posted('p2')],
    runs: [run('r', at(-10), at(60))],
    newItems: [{ id: 'n', name: 'Mango lassi', createdAt: at(-60) }],
    trending: [
      { id: 't1', name: 'Cold coffee' },
      { id: 't2', name: 'Veg puff' },
    ],
    autoOff: [],
  };
  const busy = {
    open: { state: 'CLOSING_SOON' as const, nextChangeAt: at(10), label: null },
    lateCloseAt: at(600),
    maxSlides: 8,
  };

  it('puts the urgent slides first, then the posted ones, then trending and new', () => {
    expect(kinds(full, busy)).toEqual([
      'CLOSING_SOON',
      'PREORDER',
      'OPEN_LATE',
      'SPECIAL',
      'SPECIAL',
      'TRENDING',
      'NEW',
    ]);
    expect(buildBanner(full, ctx(busy)).find((s) => s.kind === 'TRENDING')).toMatchObject({
      title: 'Trending: Cold coffee, Veg puff',
      menuItemId: 't1',
    });
  });

  it('shows at most maxSlides', () => {
    expect(kinds(full, { ...busy, maxSlides: 3 })).toEqual([
      'CLOSING_SOON',
      'PREORDER',
      'OPEN_LATE',
    ]);
  });

  it('leaves out every automatic slide the café switched off', () => {
    const off = { ...full, autoOff: ['CLOSING_SOON', 'OPEN_LATE', 'PREORDER', 'NEW', 'TRENDING'] };
    expect(kinds(off, busy)).toEqual(['SPECIAL', 'SPECIAL']);
    expect(kinds({ ...full, autoOff: ['TRENDING'] }, busy)).not.toContain('TRENDING');
  });
});

describe('bannerMaxAge', () => {
  it('caps the cache while trending can change, and leaves it when trending is off', () => {
    expect(bannerMaxAge({ autoOff: [] }, 600_000)).toBe(TRENDING_MAX_AGE_MS);
    expect(bannerMaxAge({ autoOff: [] }, 10_000)).toBe(10_000);
    expect(bannerMaxAge({ autoOff: ['TRENDING'] }, 600_000)).toBe(600_000);
  });
});
