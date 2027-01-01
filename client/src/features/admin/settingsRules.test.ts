import { describe, expect, it } from 'vitest';
import {
  rankWeightsError,
  RISKY_SETTINGS,
  SETTING_FIELDS,
  SETTING_GROUPS,
  SETTING_KEYS,
  changedSettings,
  groupKeys,
  groupSummary,
  settingHint,
  toDraft,
  validateSetting,
} from './settingsRules';
import type { SiteSettings } from '../../types/api';

const saved: SiteSettings = {
  customerOrderHistoryLimit: 20,
  maxLinesPerOrder: 30,
  orderPollMs: 4000,
  ordersPollMs: 8000,
  staffBoardPollMs: 4000,
  clientErrorSamplePercent: 100,
  maxCancellationFeePercent: 0,
  standardCancelMinutes: 1,
  holdTtlSeconds: 600,
  defaultCommissionBps: 0,
  complaintWindowHours: 24,
  reviewWindowDays: 7,
  ratingMinCount: 5,
  ratingPriorMean: 4,
  ratingPriorWeight: 10,
  complaintReviewLimit: 2,
  orderWindowHorizonWeeks: 4,
  pickupReminderMinutes: 30,
  whatsappMonthlyTemplateCap: 0,
  maxPendingCheckouts: 5,
  discoveryRadiusKm: 5,
  storeRankWeightDistance: 50,
  storeRankWeightRating: 30,
  storeRankWeightPopularity: 20,
  maxFavouriteStores: 50,
  maxActiveAnnouncements: 3,
  maxBannerSlides: 5,
  newItemDays: 7,
  trendingWindowMinutes: 120,
  trendingMinOrders: 5,
  usualsMinOrders: 2,
  usualsHalfLifeDays: 30,
  grievanceOfficerName: '',
  grievanceOfficerDesignation: '',
  grievanceOfficerEmail: '',
  grievanceOfficerPhone: '',
  sellerLegalName: '',
  sellerAddress: '',
  supportEmail: '',
  minClientVersion: '0.0.0',
  updatedAt: '2026-09-27T00:00:00Z',
};

describe('SETTING_FIELDS', () => {
  it('covers every editable SiteSettings field', () => {
    expect([...SETTING_KEYS].sort()).toEqual(
      Object.keys(saved)
        .filter((k) => k !== 'updatedAt')
        .sort(),
    );
  });

  it('mirrors the API bounds', () => {
    expect(SETTING_FIELDS.maxLinesPerOrder).toMatchObject({ min: 1, max: 100 });
    expect(SETTING_FIELDS.orderPollMs).toMatchObject({ min: 2000, max: 60_000 });
    expect(SETTING_FIELDS.minClientVersion.kind).toBe('semver');
    expect(SETTING_FIELDS.clientErrorSamplePercent).toMatchObject({ min: 0, max: 100 });
    expect(SETTING_FIELDS.maxCancellationFeePercent).toMatchObject({ min: 0, max: 100 });
    expect(SETTING_FIELDS.standardCancelMinutes).toMatchObject({ min: 1, max: 60 });
    expect(SETTING_FIELDS.holdTtlSeconds).toMatchObject({ min: 120, max: 1800 });
    expect(SETTING_FIELDS.defaultCommissionBps).toMatchObject({ min: 0, max: 5000 });
    expect(SETTING_FIELDS.complaintWindowHours).toMatchObject({ min: 1, max: 168 });
    expect(SETTING_FIELDS.complaintReviewLimit).toMatchObject({ min: 0, max: 20 });
    expect(SETTING_FIELDS.orderWindowHorizonWeeks).toMatchObject({ min: 1, max: 12 });
    expect(SETTING_FIELDS.pickupReminderMinutes).toMatchObject({ min: 5, max: 240 });
    expect(SETTING_FIELDS.whatsappMonthlyTemplateCap).toMatchObject({ min: 0, max: 1000000 });
    expect(SETTING_FIELDS.maxActiveAnnouncements).toMatchObject({ min: 1, max: 10 });
    expect(SETTING_FIELDS.maxBannerSlides).toMatchObject({ min: 1, max: 8 });
    expect(SETTING_FIELDS.newItemDays).toMatchObject({ min: 1, max: 30 });
    expect(SETTING_FIELDS.trendingWindowMinutes).toMatchObject({ min: 30, max: 720 });
    expect(SETTING_FIELDS.trendingMinOrders).toMatchObject({ min: 2, max: 100 });
  });
});

describe('validateSetting', () => {
  it('gives a negative number the range message, not "whole number"', () => {
    expect(validateSetting('customerOrderHistoryLimit', '-5')).toBe('Must be between 1 and 200.');
    expect(validateSetting('customerOrderHistoryLimit', '2.5')).toBe('Enter a whole number.');
  });

  it('accepts whole numbers within the bounds, including the edges', () => {
    expect(validateSetting('customerOrderHistoryLimit', '1')).toBeNull();
    expect(validateSetting('customerOrderHistoryLimit', '200')).toBeNull();
    expect(validateSetting('maxLinesPerOrder', ' 100 ')).toBeNull();
    expect(validateSetting('orderPollMs', '2000')).toBeNull();
    expect(validateSetting('staffBoardPollMs', '60000')).toBeNull();
    expect(validateSetting('clientErrorSamplePercent', '0')).toBeNull();
    expect(validateSetting('clientErrorSamplePercent', '100')).toBeNull();
  });

  it('rejects out-of-range, fractional, negative and non-numeric input', () => {
    expect(validateSetting('customerOrderHistoryLimit', '0')).toBe('Must be between 1 and 200.');
    expect(validateSetting('customerOrderHistoryLimit', '201')).toBe('Must be between 1 and 200.');
    expect(validateSetting('maxLinesPerOrder', '101')).toBe('Must be between 1 and 100.');
    expect(validateSetting('ordersPollMs', '1999')).toBe('Must be between 2000 and 60000.');
    expect(validateSetting('clientErrorSamplePercent', '101')).toBe('Must be between 0 and 100.');
    expect(validateSetting('clientErrorSamplePercent', '-1')).toBe('Must be between 0 and 100.');
    for (const raw of ['', '2.5', 'abc', '1e2', '--3']) {
      expect(validateSetting('maxLinesPerOrder', raw)).toBe('Enter a whole number.');
    }
    // A negative number is a whole number out of range: say the range.
    expect(validateSetting('maxLinesPerOrder', '-3')).toBe('Must be between 1 and 100.');
  });

  it('takes up to two decimals for the starting score, within 1 to 5', () => {
    for (const raw of ['4', '4.2', '4.25', '1', '5']) {
      expect(validateSetting('ratingPriorMean', raw)).toBeNull();
    }
    for (const raw of ['4.255', 'abc', '', '4.']) {
      expect(validateSetting('ratingPriorMean', raw)).toBe(
        'Enter a number with at most two decimals.',
      );
    }
    expect(validateSetting('ratingPriorMean', '5.5')).toBe('Must be between 1 and 5.');
    expect(changedSettings(saved, { ...toDraft(saved), ratingPriorMean: '4.25' })).toEqual({
      ratingPriorMean: 4.25,
    });
  });

  it('accepts only a plain x.y.z version for the minimum app version', () => {
    expect(validateSetting('minClientVersion', '1.2.3')).toBeNull();
    for (const raw of ['1.2', '1.2.3-beta', 'v1.2.3', '']) {
      expect(validateSetting('minClientVersion', raw)).toBe('Enter a version like 1.2.3.');
    }
  });
});

describe('the Policies page details', () => {
  it('missing from an older API are blank, so the other settings still save', () => {
    const { supportEmail: _missing, ...older } = saved;
    const draft = toDraft(older as typeof saved);
    expect(draft.supportEmail).toBe('');
    expect(validateSetting('supportEmail', draft.supportEmail)).toBeNull();
    expect(changedSettings(older as typeof saved, draft)).toEqual({});
  });

  it('may be empty, and are otherwise checked as the API does', () => {
    expect(validateSetting('grievanceOfficerEmail', ' ')).toBeNull();
    expect(validateSetting('grievanceOfficerEmail', 'a@b.in')).toBeNull();
    expect(validateSetting('grievanceOfficerEmail', 'a@b')).not.toBeNull();
    expect(validateSetting('grievanceOfficerPhone', '')).toBeNull();
    expect(validateSetting('grievanceOfficerPhone', '+91 80 4567 8900')).toBeNull();
    expect(validateSetting('grievanceOfficerPhone', '12345')).not.toBeNull();
    expect(validateSetting('sellerAddress', 'x'.repeat(300))).toBeNull();
    expect(validateSetting('sellerAddress', 'x'.repeat(301))).toBe('Use at most 300 characters.');
  });

  it('are sent trimmed, as text, and an emptied one as ""', () => {
    const before = { ...saved, sellerAddress: '12 Library Road' };
    expect(
      changedSettings(before, { ...toDraft(before), sellerAddress: '', supportEmail: ' a@b.in ' }),
    ).toEqual({ sellerAddress: '', supportEmail: 'a@b.in' });
  });
});

describe('toDraft and settingHint', () => {
  it('turns every setting into text', () => {
    expect(toDraft(saved)).toMatchObject({ orderPollMs: '4000', minClientVersion: '0.0.0' });
  });

  it('adds the range to integer hints only', () => {
    expect(settingHint('maxLinesPerOrder')).toMatch(/\(1\u2060–\u2060100\)$/);
    expect(settingHint('minClientVersion')).not.toMatch(/–/);
  });
});

describe('the words an admin reads', () => {
  // The admin may not be technical: a unit is spelled out, and a hint says what the number means rather than its range.
  it('spells out every unit in a label', () => {
    for (const key of SETTING_KEYS)
      expect(SETTING_FIELDS[key].label, key).not.toMatch(/\((s|ms|bps|min|h)\)/);
  });

  it('never repeats in a hint the range the form already adds', () => {
    for (const key of SETTING_KEYS)
      expect(SETTING_FIELDS[key].hint, key).not.toMatch(/\(\d+ to \d+|\(\d+\s*[–-]\s*\d+\)/);
  });
});

describe('changedSettings', () => {
  it('sends only the fields that differ from what is saved, typed for the API', () => {
    expect(changedSettings(saved, toDraft(saved))).toEqual({});
    expect(
      changedSettings(saved, {
        ...toDraft(saved),
        customerOrderHistoryLimit: '25',
        minClientVersion: ' 0.2.0 ',
      }),
    ).toEqual({ customerOrderHistoryLimit: 25, minClientVersion: '0.2.0' });
  });
});

describe('setting groups', () => {
  it('puts every setting key in exactly one group', () => {
    const grouped = SETTING_GROUPS.flatMap(({ id }) => groupKeys(id));
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...SETTING_KEYS].sort());
  });

  it('holds the fields of the design, in its order', () => {
    expect(SETTING_GROUPS.map(({ id }) => [id, groupKeys(id).length])).toEqual([
      ['ordering', 12],
      ['cancellation', 3],
      ['complaints', 2],
      ['banner', 5],
      ['discovery', 5],
      ['whatsapp', 1],
      ['legal', 7],
      ['app-health', 5],
    ]);
    expect(groupKeys('cancellation')).toEqual([
      'standardCancelMinutes',
      'maxCancellationFeePercent',
      'defaultCommissionBps',
    ]);
    expect(RISKY_SETTINGS).toEqual([
      'maxCancellationFeePercent',
      'defaultCommissionBps',
      'minClientVersion',
    ]);
  });

  it('sends only the group\u2019s keys', () => {
    const draft = { ...toDraft(saved), standardCancelMinutes: '5', maxLinesPerOrder: '40' };
    expect(changedSettings(saved, draft, groupKeys('cancellation'))).toEqual({
      standardCancelMinutes: 5,
    });
  });

  it('summarizes each group\u2019s current values, empty ones included', () => {
    expect(groupSummary('cancellation', { ...saved, standardCancelMinutes: 5 })).toBe(
      'Free cancel 5 min \u00b7 fee 0%',
    );
    expect(groupSummary('legal', saved)).toBe('No grievance officer \u00b7 no support email');
    for (const { id } of SETTING_GROUPS) expect(groupSummary(id, saved)).not.toMatch(/undefined/);
  });
});

describe('the ranking weights', () => {
  it('sends all three when one changes, as the server takes them only together', () => {
    const draft = { ...toDraft(saved), storeRankWeightDistance: '60', storeRankWeightRating: '20' };
    expect(changedSettings(saved, draft)).toEqual({
      storeRankWeightDistance: 60,
      storeRankWeightRating: 20,
      storeRankWeightPopularity: 20,
    });
    expect(changedSettings(saved, { ...toDraft(saved), discoveryRadiusKm: '7' })).toEqual({
      discoveryRadiusKm: 7,
    });
  });

  it('refuses three that do not add up to 100', () => {
    expect(rankWeightsError(toDraft(saved))).toBeNull();
    expect(rankWeightsError({ ...toDraft(saved), storeRankWeightRating: '31' })).toBe(
      'The three weights add up to 101; make them 100.',
    );
  });
});
