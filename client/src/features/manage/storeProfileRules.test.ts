import { describe, expect, it } from 'vitest';
import type { ManagedStore } from '../../types/api';
import { ApiError } from '../../services/api';
import {
  fieldErrorsOf,
  locationProblem,
  profileChanges,
  reconcileDraft,
  toggleTag,
  toProfileDraft,
} from './storeProfileRules';

const saved = {
  name: 'North',
  tagline: 'Hot chai',
  description: '',
  area: 'Campus',
  address: '1 Road',
  contactPhone: null,
  tags: [] as string[],
  location: null,
} as ManagedStore;

describe('profileChanges', () => {
  it('sends only what changed, trimmed', () => {
    expect(
      profileChanges(toProfileDraft(saved), { ...toProfileDraft(saved), tagline: ' Cold coffee ' }),
    ).toEqual({
      tagline: 'Cold coffee',
    });
    expect(
      profileChanges(toProfileDraft(saved), { ...toProfileDraft(saved), name: 'North ' }),
    ).toEqual({});
  });

  it('a blanked place or phone is sent as null (cleared); a blank tagline as empty text', () => {
    expect(
      profileChanges(toProfileDraft(saved), { ...toProfileDraft(saved), area: '  ', tagline: '' }),
    ).toEqual({
      area: null,
      tagline: '',
    });
  });
});

describe('reconcileDraft', () => {
  it("a refresh moves untouched fields and keeps the person's edits", () => {
    const before = toProfileDraft(saved);
    const draft = { ...before, contactPhone: '9876543210' };
    const next = { ...before, name: 'South' };
    expect(reconcileDraft(draft, before, next)).toEqual({ ...next, contactPhone: '9876543210' });
  });
});

describe('fieldErrorsOf', () => {
  it('maps an API refusal about one field to that field', () => {
    expect(
      fieldErrorsOf(new ApiError(400, 'VALIDATION_ERROR', 'Too long', { field: 'tagline' })),
    ).toEqual({ fields: { tagline: 'Too long' }, form: null });
  });

  it('shows another API refusal as the form message', () => {
    expect(fieldErrorsOf(new ApiError(403, 'FORBIDDEN', 'Not allowed'))).toEqual({
      fields: {},
      form: 'Not allowed',
    });
  });

  it('shows a generic message for anything else', () => {
    expect(fieldErrorsOf(new Error('boom'))).toEqual({
      fields: {},
      form: 'Something went wrong. Please try again.',
    });
  });
});

describe('toProfileDraft', () => {
  it('turns a missing place, address or phone into empty text', () => {
    expect(toProfileDraft({ ...saved, area: null, address: null, contactPhone: null })).toEqual({
      name: 'North',
      tagline: 'Hot chai',
      description: '',
      area: '',
      addressLine: '',
      contactPhone: '',
      supportWhatsappNumber: '',
      tags: '',
      lat: '',
      lng: '',
    });
  });

  it('keeps the ones that are set', () => {
    expect(toProfileDraft({ ...saved, contactPhone: '9876543210' })).toMatchObject({
      area: 'Campus',
      addressLine: '1 Road',
      contactPhone: '9876543210',
    });
  });
});

describe('profileChanges (more)', () => {
  it('blanking an address or a phone clears it; blanking the name sends empty text', () => {
    const before = toProfileDraft({ ...saved, contactPhone: '9876543210' });
    expect(
      profileChanges(before, { ...before, addressLine: '', contactPhone: ' ', name: '' }),
    ).toEqual({ addressLine: null, contactPhone: null, name: '' });
  });

  it('an unchanged field whose saved value has stray spaces is not sent', () => {
    const before = { ...toProfileDraft(saved), tagline: 'Hot chai  ' };
    expect(profileChanges(before, { ...before, tagline: 'Hot chai' })).toEqual({});
  });
});

describe('cuisine and location', () => {
  const placed = { ...saved, tags: ['thali'], location: { lat: 12.9716, lng: 77.5946 } };
  const before = toProfileDraft(placed);

  it('sends only what changed, a cleared location as null and cleared tags as []', () => {
    expect(profileChanges(before, before)).toEqual({});
    expect(profileChanges(before, { ...before, tags: 'thali,rolls' })).toEqual({
      tags: ['thali', 'rolls'],
    });
    expect(profileChanges(before, { ...before, tags: '', lat: '', lng: '' })).toEqual({
      tags: [],
      location: null,
    });
    expect(profileChanges(before, { ...before, lng: ' 77.6 ' })).toEqual({
      location: { lat: 12.9716, lng: 77.6 },
    });
  });

  it('a fourth tag cannot be chosen; an unlisted one is dropped', () => {
    const known = ['a', 'b', 'c', 'd'];
    expect(toggleTag('a,b,c', 'd', known)).toBe('a,b,c');
    expect(toggleTag('a,b,c', 'b', known)).toBe('a,c');
    expect(toggleTag('gone,a', 'b', known)).toBe('a,b');
  });

  it('refuses half a location and one out of range', () => {
    expect(locationProblem({ lat: '', lng: '' })).toBeNull();
    expect(locationProblem({ lat: '-90', lng: '180' })).toBeNull();
    for (const [lat, lng] of [
      ['12', ''],
      ['91', '0'],
      ['0', '181'],
      ['12,9', '77'],
    ] as const)
      expect(locationProblem({ lat, lng })).not.toBeNull();
  });

  it('a refresh keeps both numbers when either was edited', () => {
    const next = { ...before, lat: '1', lng: '2', tags: 'rolls' };
    expect(reconcileDraft({ ...before, lat: '13' }, before, next)).toMatchObject({
      lat: '13',
      lng: before.lng,
      tags: 'rolls',
    });
    expect(reconcileDraft(before, before, next)).toEqual(next);
  });
});
