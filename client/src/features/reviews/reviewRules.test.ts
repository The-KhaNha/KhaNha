import { describe, expect, it } from 'vitest';
import { draftFrom, reviewCardState, reviewFailure, reviewInput, tagLabel } from './reviewRules';
import type { OrderReview } from '../../types/api';

const now = new Date('2026-12-27T10:00:00Z');
const later = '2026-12-28T00:00:00Z';
const earlier = '2026-12-26T00:00:00Z';
const lines = [{ id: 'l1' }, { id: 'l2' }] as Parameters<typeof reviewInput>[1];

describe('reviewCardState', () => {
  it('offers nothing before collection, without a review field, or past the window', () => {
    expect(reviewCardState('READY', { id: null, until: later }, now)).toBeNull();
    expect(reviewCardState('COLLECTED', null, now)).toBeNull();
    expect(reviewCardState('COLLECTED', undefined, now)).toBeNull();
    expect(reviewCardState('COLLECTED', { id: null, until: earlier }, now)).toBeNull();
  });

  it('invites a rating, then shows the stars with an edit time only while it runs', () => {
    expect(reviewCardState('COLLECTED', { id: null, until: later }, now)).toEqual({ kind: 'rate' });
    const rated = { id: 'r1', rating: 4, comment: null, tags: [], items: [], editableUntil: later };
    expect(reviewCardState('COLLECTED', rated, now)).toEqual({
      kind: 'rated',
      rating: 4,
      editableUntil: later,
    });
    expect(reviewCardState('COLLECTED', { ...rated, editableUntil: earlier }, now)).toEqual({
      kind: 'rated',
      rating: 4,
      editableUntil: null,
    });
  });

  it('offers no change from an older API’s answer without the comment, tags and dish ratings', () => {
    // A rollback's API: a change would replace the review whole and wipe what this answer leaves out.
    const partial = { id: 'r1', rating: 4, editableUntil: later } as unknown as OrderReview;
    expect(reviewCardState('COLLECTED', partial, now)).toEqual({
      kind: 'rated',
      rating: 4,
      editableUntil: null,
    });
  });
});

describe('draft and body', () => {
  it('starts empty, or from the whole earlier review', () => {
    expect(draftFrom({ id: null, until: later })).toEqual({
      rating: 0,
      comment: '',
      tags: [],
      liked: {},
    });
    expect(draftFrom(null).rating).toBe(0);
    const earlier = {
      id: 'r1',
      rating: 5,
      comment: 'Good',
      tags: ['quick'],
      items: [{ orderItemId: 'l2', liked: false }],
      editableUntil: later,
    };
    expect(draftFrom(earlier)).toEqual({
      rating: 5,
      comment: 'Good',
      tags: ['quick'],
      liked: { l2: false },
    });
  });

  it('sends rated lines only and leaves out a blank comment', () => {
    const draft = { rating: 4, comment: '  ', tags: [], liked: { l2: true, gone: true } };
    expect(reviewInput(draft, lines)).toEqual({
      rating: 4,
      tags: [],
      items: [{ orderItemId: 'l2', liked: true }],
    });
    expect(reviewInput({ ...draft, comment: ' Hot ' }, lines).comment).toBe('Hot');
  });
});

describe('words', () => {
  it('names the two refusals and passes any other message through', () => {
    expect(reviewFailure('REVIEW_EXISTS', 'x').closed).toBe(true);
    expect(reviewFailure('REVIEW_NOT_ALLOWED', 'x')).toEqual({
      text: 'This order can no longer be rated.',
      closed: true,
    });
    expect(reviewFailure('UNREACHABLE', 'Offline.')).toEqual({ text: 'Offline.', closed: false });
  });

  it('labels tags, a new one by its words', () => {
    expect(tagLabel('good_value')).toBe('Good value');
    expect(tagLabel('very_hot')).toBe('very hot');
  });
});
