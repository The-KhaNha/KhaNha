import { describe, expect, it } from 'vitest';
import type { Announcement } from '../../types/api';
import {
  SLIDE_LIMITS,
  fromLocalInput,
  movedPositions,
  toLocalInput,
  toSlideDraft,
  toSlideInput,
  validateSlide,
  type SlideDraft,
} from './bannerRules';

const draft = (extra: Partial<SlideDraft> = {}): SlideDraft => ({
  kind: 'SPECIAL',
  title: 'Paneer roll',
  body: '',
  menuItemId: '',
  startsAt: '2026-12-19T10:00',
  endsAt: '',
  ...extra,
});
const saved = (id: string, position: number): Announcement => ({
  id,
  kind: 'SPECIAL',
  title: id,
  body: null,
  imageUrl: null,
  menuItemId: null,
  position,
  startsAt: '2026-12-19T04:30:00.000Z',
  endsAt: null,
  createdAt: '2026-12-19T04:30:00.000Z',
});

describe('bannerRules', () => {
  it('keeps the saved instants while the time fields are untouched, and drops them once edited', () => {
    const slide = {
      ...saved('s', 0),
      startsAt: '2026-12-19T04:30:35.000Z',
      endsAt: '2026-12-19T04:30:55.000Z',
    };
    const d = toSlideDraft(slide);
    expect(validateSlide(d)).toEqual({});
    expect(toSlideInput(d)).toMatchObject({ startsAt: slide.startsAt, endsAt: slide.endsAt });
    const edited = { ...d, endsAt: '2026-12-19T23:00' };
    expect(toSlideInput(edited).endsAt).toBe(fromLocalInput('2026-12-19T23:00'));
  });

  it('takes the API bounds', () => {
    expect(SLIDE_LIMITS).toEqual({ titleMax: 60, bodyMax: 200 });
  });

  it('round-trips a device-local time', () => {
    const iso = fromLocalInput('2026-12-19T17:30');
    expect(iso).not.toBeNull();
    expect(toLocalInput(iso!)).toBe('2026-12-19T17:30');
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('not a time')).toBeNull();
  });

  it('accepts a slide at the bounds and refuses one past them', () => {
    expect(validateSlide(draft({ title: 'x'.repeat(60), body: 'y'.repeat(200) }))).toEqual({});
    expect(validateSlide(draft({ title: 'x'.repeat(61), body: 'y'.repeat(201) }))).toEqual({
      title: 'At most {max} characters.',
      body: 'At most {max} characters.',
    });
    expect(validateSlide(draft({ title: '   ' })).title).toBe('Give the slide a title.');
  });

  it('wants a start, and an end after it', () => {
    expect(validateSlide(draft({ startsAt: '' })).startsAt).toBe('Pick when it starts.');
    expect(validateSlide(draft({ endsAt: '2026-12-19T10:00' })).endsAt).toBe(
      'The end must be after the start.',
    );
    expect(validateSlide(draft({ endsAt: '2026-12-19T10:01' }))).toEqual({});
  });

  it('sends no item for a platform notice, and null for an empty text or item', () => {
    expect(toSlideInput(draft({ body: '  ' }))).toMatchObject({ body: null, menuItemId: null });
    expect(toSlideInput(draft(), true)).not.toHaveProperty('menuItemId');
  });

  it('starts a new slide now, with no end', () => {
    const now = new Date(2026, 11, 19, 9, 5);
    expect(toSlideDraft(null, now)).toMatchObject({ startsAt: '2026-12-19T09:05', endsAt: '' });
  });

  it('drops an item that is no longer on the menu, and keeps one that is', () => {
    const slide = { ...saved('a1', 0), menuItemId: 'gone' };
    expect(toSlideDraft(slide, undefined, ['kept']).menuItemId).toBe('');
    expect(toSlideDraft(slide, undefined, ['gone']).menuItemId).toBe('gone');
  });

  it('moves a slide by saving only the positions that change', () => {
    const slides = [saved('a', 0), saved('b', 1), saved('c', 2)];
    expect(movedPositions(slides, 'b', -1)).toEqual([
      { id: 'b', position: 0 },
      { id: 'a', position: 1 },
    ]);
    expect(movedPositions(slides, 'a', -1)).toEqual([]);
    expect(movedPositions(slides, 'c', 1)).toEqual([]);
    // Positions with gaps are closed up as the slide moves.
    expect(movedPositions([saved('a', 3), saved('b', 7)], 'a', 1)).toEqual([
      { id: 'b', position: 0 },
      { id: 'a', position: 1 },
    ]);
  });
});
