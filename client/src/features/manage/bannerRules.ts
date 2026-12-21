import { tr } from '../../lib/i18n';
import type { AnnouncementInput } from '../../services/announcements';
import type { Announcement, BannerSlide, StoreSettings } from '../../types/api';
import { VALIDATION } from '../config/fallbacks';

/** The API's bounds on a posted slide (server LIMITS.announcement, kept equal by limits-parity.safe.test.ts). */
export const SLIDE_LIMITS = VALIDATION.announcement;

export const SLIDE_KINDS: { value: Announcement['kind']; label: string }[] = [
  { value: 'SPECIAL', label: tr("Today's special") },
  { value: 'HOLIDAY', label: tr('Holiday special') },
  { value: 'ANNOUNCEMENT', label: tr('Announcement') },
  { value: 'PROMOTION', label: tr('Promotion') },
];

export type AutoSlide = StoreSettings['bannerAutoOff'][number];

/** The automatic slides a café can switch off, in the banner's order. */
export const AUTO_SLIDES: { key: AutoSlide; label: string; hint: string }[] = [
  { key: 'CLOSING_SOON', label: tr('Closing soon'), hint: tr('"Last orders in 20 min"') },
  { key: 'PREORDER', label: tr('Pre-orders open'), hint: tr('Each pre-order taking orders now') },
  { key: 'OPEN_LATE', label: tr('Open late today'), hint: tr('Special hours that close later') },
  { key: 'TRENDING', label: tr('Trending'), hint: tr('Items many people ordered just now') },
  { key: 'NEW', label: tr('New on the menu'), hint: tr('Items added in the last few days') },
];

/** The form as typed; times are the device's own `datetime-local` text, "" for none. */
export interface SlideDraft {
  kind: Announcement['kind'];
  title: string;
  body: string;
  /** "" for none. */
  menuItemId: string;
  startsAt: string;
  endsAt: string;
  /**
   * The saved instants, kept so an untouched time field resubmits its exact instant: the minute-precision input text
   * drops seconds and cannot tell a repeated daylight-saving hour apart.
   */
  saved?: { startsAt: string; endsAt: string | null };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** An instant as a `datetime-local` value in the device's zone ("2026-12-19T17:30"). */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `datetime-local` value (the device's zone) as an ISO instant; "" or an unreadable value is null. */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * `itemIds`: the items the form offers. A slide whose item has gone from the menu (archived) starts with no item, as the
 * select shows, so saving it again is not refused for an item the manager cannot see.
 */
export function toSlideDraft(
  saved: Announcement | null,
  now = new Date(),
  itemIds?: readonly string[],
): SlideDraft {
  const item = saved?.menuItemId ?? '';
  return {
    kind: saved?.kind ?? 'SPECIAL',
    title: saved?.title ?? '',
    body: saved?.body ?? '',
    menuItemId: itemIds && item && !itemIds.includes(item) ? '' : item,
    startsAt: toLocalInput(saved?.startsAt ?? now.toISOString()),
    endsAt: saved?.endsAt ? toLocalInput(saved.endsAt) : '',
    ...(saved && { saved: { startsAt: saved.startsAt, endsAt: saved.endsAt } }),
  };
}

/** A field's instant: the saved one while the text is still what it was converted to, else the typed text's. */
function instant(draft: SlideDraft, field: 'startsAt' | 'endsAt'): string | null {
  const iso = draft.saved?.[field];
  return iso && draft[field] === toLocalInput(iso) ? iso : fromLocalInput(draft[field]);
}

export type SlideErrors = Partial<Record<'title' | 'body' | 'startsAt' | 'endsAt', string>>;

/**
 * What the API would refuse, said before the round-trip: English keys, drawn with `t(key, { max })` (the field's
 * bound) so a language switch redraws them.
 */
export function validateSlide(draft: SlideDraft): SlideErrors {
  const errors: SlideErrors = {};
  const title = draft.title.trim();
  if (!title) errors.title = tr('Give the slide a title.');
  else if (title.length > SLIDE_LIMITS.titleMax) errors.title = tr('At most {max} characters.');
  if (draft.body.trim().length > SLIDE_LIMITS.bodyMax)
    errors.body = tr('At most {max} characters.');
  const starts = instant(draft, 'startsAt');
  if (!starts) errors.startsAt = tr('Pick when it starts.');
  const ends = instant(draft, 'endsAt');
  if (draft.endsAt && !ends) errors.endsAt = tr('Pick a valid end.');
  else if (starts && ends && Date.parse(ends) <= Date.parse(starts))
    errors.endsAt = tr('The end must be after the start.');
  return errors;
}

/** The body of a save: every field the form holds (a platform notice has no item). */
export function toSlideInput(draft: SlideDraft, platform = false): AnnouncementInput {
  return {
    kind: draft.kind,
    title: draft.title.trim(),
    body: draft.body.trim() || null,
    ...(platform ? {} : { menuItemId: draft.menuItemId || null }),
    startsAt: instant(draft, 'startsAt') ?? new Date().toISOString(),
    endsAt: instant(draft, 'endsAt'),
  };
}

/** The saves that move slide `id` one place up (-1) or down (1): each slide whose position is not its new index. */
export function movedPositions(
  slides: Announcement[],
  id: string,
  step: -1 | 1,
): { id: string; position: number }[] {
  const from = slides.findIndex((s) => s.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= slides.length) return [];
  const order = [...slides];
  [order[from], order[to]] = [order[to]!, order[from]!];
  return order.flatMap((s, position) => (s.position === position ? [] : [{ id: s.id, position }]));
}

/** The saved slides as the banner would draw them, for the editor's preview (times aside). */
export const toPreviewSlides = (slides: Announcement[]): BannerSlide[] =>
  slides.map((s) => ({
    id: s.id,
    kind: s.kind,
    title: s.title,
    body: s.body,
    imageUrl: s.imageUrl,
    menuItemId: s.menuItemId,
    orderWindowRunId: null,
  }));
